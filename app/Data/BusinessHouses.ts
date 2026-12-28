/**
 * House numbers from business addresses (#322), for streets no register has houses on.
 *
 *   <build>/businesses/country=<CC>/staged.parquet  number, street and point of each business
 *   <build>/businesses/country=<CC>/houses.parquet  what the address store takes, one row per house
 *   <build>/businesses/country=<CC>/report.json     counts, and how far known houses lie from the register's
 *
 * Overture's places theme (licence row S48) has the street address and the
 * position of millions of businesses. Measured where a register has the same
 * house, half of them lie within 13 m of it in the United States and 95%
 * within 150 m. Great Britain, Sweden, Greece or Bavaria have no register in
 * the build, and there a business is the only house known.
 *
 * **Read.** Only the address line, its country and the point: never a name,
 * phone, website or category. A record Foursquare contributed to is left out,
 * so its notice is not needed. One in 32 is held out (`HELD_OUT`), and
 * `bench:recall` (#319) asks only for those: it would measure the data
 * against itself otherwise. So is a point where a geocoder gave up and put
 * businesses of many streets (#392).
 *
 * **Attached.** A business belongs to the nearest street of its match key, by
 * the points of the street's houses (`HOUSE_STREET_M`) or of a street without
 * any (`BARE_STREET_M`: a street source may give one point for all of it), or
 * by how far the road reaches, where its register says so (Britain, #409). It
 * never makes a street, a town or a postcode. One without the kind of street
 * (`Pólvora 10`) belongs to the only street near of that name, `Privada
 * Pólvora`, where that is as good (`bareStreetKey`). Where that street has a house
 * from a register within `HOUSE_STREET_M` the register speaks, and the
 * business only tells how well the two agree. A country where fewer than
 * `AGREEING_SHARE` of `COMPARED_AT_LEAST` known houses lie within `AGREEING_M`
 * takes none.
 *
 * **Registers with gaps.** A register that lacks many of the numbers its
 * neighbourhood's businesses give is not complete there: one of a few cities
 * (Greece) or with houses missing by the thousand (Portugal, Canada). Where
 * it knows fewer than `COMPLETE_SHARE` of at least `GAP_NUMBERS` numbers in a
 * twentieth of a degree, businesses add the numbers it lacks on its own
 * streets too (#408). A complete register knows nearly all, and is believed.
 *
 * **Official lists.** The United Kingdom's food register (#380) and Mexico's
 * directory of businesses (#383) are read as well (app/Data/HouseRegisters.ts).
 * They are joined the same way, and where both have a house the list's point
 * is taken. A list also adds the numbers a street with houses lacks: Mexico's
 * register has most streets and half of their houses. Each of the two must
 * agree with the register on its own.
 *
 * Businesses at one number become one point, unless most of them lie more
 * than `AGREEING_M` from their middle. The point is stored as `parcel`, the
 * address store's approximate placement, so an answer says `interpolated`.
 */

import type { RoadExtents } from './sources/os-open-names'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { INGESTED_STATUSES } from '../Jobs/StageSourceJob'
import DataSource from '../Models/DataSource'
import SourceRelease from '../Models/SourceRelease'
import { HELD_OUT } from './bench/recall'
import { profileFor } from '../Search/profiles'
import { streetOnlyFile, tier2InputFile } from './Clustering'
import { duckdbExec, duckdbRows } from './duckdb'
import { bareStreetKey, looseAmericanKey, looseStreetKey } from './LooseStreets'
import { boundsFilter, LOST_POINT_STREETS, overturePlacesPath, poiSourceSlug } from './Pois'
import { freshWriter } from './sink'
import { EXTENTS_SOURCE } from './sources/os-open-names'
import { assertCountry, quoteSql, sha256File } from './Staging'
import { usStreetMatcher } from './TigerRanges'

/** Bump when the output changes for the same input. */
export const BUSINESS_HOUSES_VERSION = 7

/** How far a business may lie from a house of its street, and from a register's house that speaks for the number. */
export const HOUSE_STREET_M = 300
/** How far it may lie from the point of a street without houses. */
export const BARE_STREET_M = 1000
export const AGREEING_M = 150
export const AGREEING_SHARE = 0.85
export const COMPARED_AT_LEAST = 500
/** The share of the numbers businesses give that a complete register has, and how many an area needs to be judged by. */
export const COMPLETE_SHARE = 0.8
export const GAP_NUMBERS = 20

/** Join cells: at least `BARE_STREET_M` high, and as wide up to 60 degrees north. */
const CELL_LAT = 0.01
const CELL_LNG = 0.02

export const businessDir = (buildDir: string, country: string): string => join(buildDir, 'businesses', `country=${assertCountry(country)}`)
export const businessHousesFile = (buildDir: string, country: string): string => join(businessDir(buildDir, country), 'houses.parquet')
export const businessReportFile = (buildDir: string, country: string): string => join(businessDir(buildDir, country), 'report.json')

export interface BusinessHousesReport {
  version: number
  overtureRelease: string
  /** The source the houses are credited to. */
  slug: string
  addressesSha256: string
  streetsSha256: string
  /** The register read beside the businesses, its snapshot and the file's checksum. */
  registerSlug?: string
  registerVersion?: string
  registerSha256?: string
  /** The roads' extents (#409), for a country whose register gives them. */
  extentsSha256?: string
  /** Businesses with a house number and a street. */
  read: number
  /** Of those, on a street of the build. */
  onStreet: number
  /** Of those, where a register has houses. */
  covered: number
  /** Of those, whose number the register has on that street, and how many lie within `AGREEING_M` of it. */
  compared: number
  agreeing: number
  /** Houses handed to the address store; 0 when the country's businesses disagree with its register too often. */
  houses: number
  /** Of those, the numbers businesses add to streets a register with gaps has houses on, and the areas with such gaps (#408). */
  gapHouses: number
  gapAreas: number
  /** Of the houses, the ones the official list gives, and how many of its houses the register has, and has near. */
  registerHouses: number
  registerCompared: number
  registerAgreeing: number
  /** Houses both businesses and the official list give, and how many of them lie within `AGREEING_M` of each other (#409). */
  givenByBoth?: number
  bothAgreeing?: number
  /** Numbers left out because their businesses lie apart. */
  apart: number
  builtAt: string
}

/** Whether a country's businesses agree with its register often enough; one with too few to compare is judged by the others. */
export function businessesAgree(report: Pick<BusinessHousesReport, 'compared' | 'agreeing'>): boolean {
  return report.compared < COMPARED_AT_LEAST || report.agreeing / report.compared >= AGREEING_SHARE
}

/** The places release of a country as a source release, recorded once; null while the source is not cleared for ingest. */
export const businessSourceRelease = (country: string, overtureRelease: string): Promise<number | null> =>
  clearedRelease(poiSourceSlug(country), overtureRelease, overturePlacesPath(overtureRelease))

/** One version of the source `slug` as a source release, recorded once; null while the source is not cleared for ingest. */
export async function clearedRelease(slug: string, version: string, url: string): Promise<number | null> {
  const source = DataSource.where('slug', slug).first()
  if (!source || !(INGESTED_STATUSES as readonly string[]).includes(source.status as string))
    return null
  const existing = SourceRelease.where('data_source_id', source.id).where('version', version).first()
  const release = existing ?? await SourceRelease.create({ dataSourceId: source.id, version, url, fetchedAt: new Date().toISOString() })
  return Number(release.id)
}

// Characters beyond ASCII are code points here: Bun writes them as `\u2013` in a raw string, which DuckDB cannot read.
/** `12 High Street`, `Unit 3, 12a High Street`, `5-7 rue X`, `12 bis rue X`: the number before the street. A range is its first number. */
const NUMBER_FIRST = String.raw`(?i)(?:^|[,;] ?)(\d{1,6}(?: ?(?:bis|ter|quater)\b|[a-z]\b)?)(?: ?[-\x{2013}/&] ?\d{1,6}[a-z]?)?,? +([^,;]*\p{L}[^,;]*)`
/** `Hauptstraße 12 a`, `Via Roma, 12`, `Calle Mayor nº 5, bajo`, `Straße des 17. Juni 135`, `Av. 29 de Agosto 20 Lj 4`: the number after it. Portugal's ground floor, `3 r/c`, is cut off before. */
const NUMBER_LAST = String.raw`(?i)^([^,;]*?[^\d,;\s])[\s,]+(?:nr\.? ?|n[.\x{b0}\x{ba}o]{0,2} ?)?(\d{1,5}(?: ?[a-z]\b)?)\.?(?:\s*[,;/(\-\x{2013}&+].*|[ ](?:(?:lj|loja|lote|lt|sl|sala|bloco|bloque|bl|piso|andar|local|bajos?|planta|puerta|pta|interno|int|scala|esc|esq|dto|apto?|nave|oficina|cave|lokal|lok)\b|[eya] \d).*)?$`
/** What follows the street in North America: `Main St Ste 400`, `5th Ave # 12`. */
const UNIT_AFTER = String.raw`(?i)[ ](?:#|(?:ste|suite|unit|apt|fl|floor|rm|room|bldg|building|lot|spc|space|trlr)\b|(?:office|pmb|un|bureau|bur) ?#?\d).*$`

/** A street called by its number: `10 Street`, `17 Ave SW`, `103a St`, `100th Avenue NW`. */
const NUMBERED_STREET = String.raw`\d{1,3} ?[a-z]?(?:st|nd|rd|th|e)? (?:street|st|avenue|ave|av)\b\.?(?:$| ?[,;#(].*| (?:[ns]\.?[ew]?|[ew]|north|south|east|west|northeast|northwest|southeast|southwest|unit|suite|ste|bldg)\b.*| \d.*)`
/** `618 - 10 Street`: house and numbered street. */
const HOUSE_DASH_STREET = String.raw`(?i)^(\d{1,6}[a-z]?) ?[-\x{2013}] ?(${NUMBERED_STREET})$`
/** `400 - Bayfield St`: house and street. */
const HOUSE_DASH_NAME = String.raw`(?i)^(\d{1,6}[a-z]?) ?[-\x{2013}] ?(\p{L}{2}.*)$`
/** `201-391 av Brochu`, `208-8128 128 St`: two numbers and the street. */
const TWO_NUMBERS = String.raw`(?i)^(\d{1,6})[a-z]? ?[-\x{2013}] ?(\d{1,6})([a-z]? (?:\p{L}.*|${NUMBERED_STREET}))$`

/**
 * A Canadian line with its house number first. Of two numbers with a dash the
 * second is the house and the first the unit, as Canada Post writes them: near
 * 27,240 such businesses the register has the second 21,365 times and the first
 * 5,821 (#426). Houses next to each other stay a range (`5-7 rue X`).
 */
const canadianLine = (line: string): string => {
  const part = (pattern: string, group: number): string => `regexp_extract(${line}, ${quoteSql(pattern)}, ${group})`
  const [first, second] = [1, 2].map(group => `TRY_CAST(${part(TWO_NUMBERS, group)} AS INT)`)
  return `CASE WHEN regexp_matches(${line}, ${quoteSql(HOUSE_DASH_STREET)}) THEN ${part(HOUSE_DASH_STREET, 1)} || ' ' || ${part(HOUSE_DASH_STREET, 2)}
        WHEN regexp_matches(${line}, ${quoteSql(HOUSE_DASH_NAME)}) THEN ${part(HOUSE_DASH_NAME, 1)} || ' ' || ${part(HOUSE_DASH_NAME, 2)}
        WHEN ${second} IS NOT NULL AND ${second} - ${first} NOT IN (2, 4) THEN ${part(TWO_NUMBERS, 2)} || ${part(TWO_NUMBERS, 3)}
        ELSE ${line} END`
}

/**
 * Writes the number, street and point of every business of `country` with both.
 * Closed ones too, whatever Overture's confidence in them: a house outlives its
 * shop, and such addresses are as right as the others (#382).
 */
export function stageBusinessesSql(input: { places: string, country: string, out: string }): string {
  const country = assertCountry(input.country)
  const first = profileFor(country)?.numberPosition !== 'last'
  const street = ['US', 'CA'].includes(country) ? `regexp_replace(part.street, ${quoteSql(UNIT_AFTER)}, '')` : 'part.street'
  return `COPY (
  WITH houses AS (SELECT upper(replace(part.number, ' ', '')) AS number, trim(${street}) AS street, lat, lon, round(lat * 100000)::BIGINT AS y, round(lon * 100000)::BIGINT AS x
  FROM (
    SELECT regexp_extract(line, ${quoteSql(first ? NUMBER_FIRST : NUMBER_LAST)}, ${first ? `['number', 'street']` : `['street', 'number']`}) AS part, lat, lon
    FROM (
      SELECT ${country === 'CA' ? canadianLine('line') : 'line'} AS line, lat, lon FROM (SELECT trim(regexp_replace(regexp_replace(addresses[1].freeform, '\\s+', ' ', 'g'), '(?i)[ ,]+r/c\\b.*$', '')) AS line, round((bbox.ymin + bbox.ymax) / 2, 6)::DOUBLE AS lat, round((bbox.xmin + bbox.xmax) / 2, 6)::DOUBLE AS lon
      FROM read_parquet(${quoteSql(input.places)}, hive_partitioning = 0)
      WHERE ${boundsFilter([country])}
        AND upper(addresses[1].country) = ${quoteSql(country)}
        AND len(list_filter(sources, lambda s: s.dataset ILIKE '%foursquare%')) = 0
        AND NOT ${HELD_OUT})
    )
  )
  WHERE part.number <> '' AND NOT regexp_matches(part.number, '^0') AND length(trim(${street})) > 1),
  -- Where a geocoder gave up: a point with businesses of many streets, no single one of them the most (misplacedPoisSql, #392).
  lost AS (
    SELECT y, x FROM (SELECT y, x, left(regexp_replace(strip_accents(lower(street)), '[^\\p{L}\\d]+', '', 'g'), 6) AS begun, count(*) AS n FROM houses GROUP BY ALL)
    GROUP BY ALL HAVING count(*) >= ${LOST_POINT_STREETS} AND max(n) * 2 <= sum(n))
  SELECT DISTINCT number, street, lat, lon FROM houses ANTI JOIN lost USING (y, x)
  ORDER BY street, number, lat, lon
) TO ${quoteSql(input.out)} (FORMAT parquet, COMPRESSION zstd)`
}

const metres = (aLat: string, aLon: string, bLat: string, bLon: string): string =>
  `(111320 * sqrt(pow(${aLat} - ${bLat}, 2) + pow((${aLon} - ${bLon}) * cos(radians(${aLat})), 2)))`
const cell = (lat: string, lon: string): string => `CAST(floor(${lat} / ${CELL_LAT}) AS INTEGER) AS cy, CAST(floor(${lon} / ${CELL_LNG}) AS INTEGER) AS cx`

/** An official list of addresses: `line`, `reading`, `number`, `street`, `lat`, `lon` (app/Data/HouseRegisters.ts). */
export interface HouseRegister {
  file: string
  slug: string
  version: string
}

/**
 * The roads known by their extent (#409): a business lies in it, or beside it by no more than a street with
 * houses may be away. Of two roads around one business the nearer middle is its road.
 */
function extentsSql(extents: string, streetOnly: string): string {
  const box = `greatest(x.south - b.lat, b.lat - x.north, 0) * 111320`
  const across = `greatest(x.west - b.lon, b.lon - x.east, 0) * 111320 * cos(radians(b.lat))`
  return `
INSERT INTO near
  SELECT b.k, x.street_id, min(sqrt(pow(${box}, 2) + pow(${across}, 2))) AS d, min(${metres('b.lat', 'b.lon', 'x.lat', 'x.lon')}) AS mid_d, NULL
  FROM b JOIN (SELECT o.street_id, m.street_match, e.south, e.west, e.north, e.east, o.lat_e6 / 1e6 AS lat, o.lng_e6 / 1e6 AS lon
    FROM read_parquet(${quoteSql(streetOnly)}) o JOIN m ON m.street = o.street JOIN read_parquet(${quoteSql(extents)}) e ON o.source_slug = ${quoteSql(EXTENTS_SOURCE)} AND e.id = o.source_id WHERE e.south IS NOT NULL) x
  ON x.street_match = b.street_match AND b.lat BETWEEN x.south - 0.003 AND x.north + 0.003 AND b.lon BETWEEN x.west - 0.006 AND x.east + 0.006
  WHERE sqrt(pow(${box}, 2) + pow(${across}, 2)) <= ${HOUSE_STREET_M}
  GROUP BY b.k, x.street_id;`
}

/** The statements that find each business's street and write the houses and the counts. */
export function joinBusinessesSql(input: { staged: string, register?: string, addresses: string, streetOnly: string, matches: string, slug: string, registerSlug?: string, twoNumbers?: boolean, extents?: string, out: string, counts: string }): string {
  const register = input.register ? `\n  UNION ALL SELECT -line, reading, number, street, lat, lon, true FROM read_parquet(${quoteSql(input.register)})` : ''
  return `
-- One line has several readings where its street and town run together; the first that is a street near is the one.
CREATE TEMP TABLE s AS SELECT row_number() OVER (ORDER BY street, number, lat, lon) AS line, 0 AS reading, number, street, lat, lon, false AS official FROM read_parquet(${quoteSql(input.staged)})${register};
CREATE TEMP TABLE m AS SELECT * FROM read_json(${quoteSql(input.matches)}, format = 'newline_delimited', columns = {street: 'VARCHAR', street_match: 'VARCHAR', bare: 'VARCHAR'});
CREATE TEMP TABLE b AS SELECT row_number() OVER (ORDER BY s.street, s.number, s.lat, s.lon, s.line) AS k, s.line, s.reading, s.official, s.number, m.street_match, m.bare <> '' AND m.bare = m.street_match AS kindless, s.lat, s.lon, ${cell('s.lat', 's.lon')}
  FROM s JOIN m ON m.street = s.street WHERE m.street_match <> '';
-- The names of the streets asked for, and of those a business without the kind of street may mean.
CREATE TEMP TABLE asked AS SELECT * FROM m WHERE street_match IN (SELECT street_match FROM b) OR (bare <> '' AND bare IN (SELECT street_match FROM b WHERE kindless));
CREATE TEMP TABLE h AS SELECT a.street_id, m.street_match, m.bare, upper(replace(a.house_number, ' ', '')) AS number, a.lat_e6 / 1e6 AS lat, a.lng_e6 / 1e6 AS lon
  FROM read_parquet(${quoteSql(input.addresses)}) a JOIN asked m ON m.street = a.street;
-- A register's 12A or 5-7 is a 12 or a 5 as well, and a Czech or Slovak 1234/5 is written 5, 1234 or both.
CREATE TEMP TABLE written AS SELECT street_id, lat, lon, unnest(list_distinct(list_filter([number, regexp_extract(number, '^\\d+')]${input.twoNumbers ? ` || [regexp_extract(number, '/(.+)$', 1), regexp_extract(number, '/(\\d+)', 1)]` : ''}, lambda n: n <> ''))) AS number FROM h;
-- The points a street is found by, one for each 50 metres or so.
CREATE TEMP TABLE p AS
  SELECT *, ${cell('lat', 'lon')} FROM (
    SELECT street_id, street_match, bare, true AS housed, avg(lat) AS lat, avg(lon) AS lon FROM h GROUP BY street_id, street_match, bare, floor(lat * 2000), floor(lon * 2000)
    UNION ALL
    SELECT o.street_id, m.street_match, m.bare, false, o.lat_e6 / 1e6, o.lng_e6 / 1e6 FROM read_parquet(${quoteSql(input.streetOnly)}) o JOIN asked m ON m.street = o.street${input.extents ? ` ANTI JOIN read_parquet(${quoteSql(input.extents)}) x ON o.source_slug = ${quoteSql(EXTENTS_SOURCE)} AND x.id = o.source_id AND x.south IS NOT NULL` : ''});
CREATE TEMP TABLE near AS
  SELECT c.k, p.street_id, min(d) AS d, min(d) AS mid_d, min(d) FILTER (housed) AS house_d
  FROM (SELECT k, street_match, lat, lon, cy + cell // 3 - 1 AS cy, cx + cell % 3 - 1 AS cx FROM (SELECT *, unnest(range(9)) AS cell FROM b)) c
  JOIN p ON p.street_match = c.street_match AND p.cy = c.cy AND p.cx = c.cx, LATERAL (SELECT ${metres('c.lat', 'c.lon', 'p.lat', 'p.lon')} AS d)
  WHERE d <= CASE WHEN housed THEN ${HOUSE_STREET_M} ELSE ${BARE_STREET_M} END
  GROUP BY c.k, p.street_id;${input.extents ? extentsSql(input.extents, input.streetOnly) : ''}
-- A business that names no kind of street, on no street of its key: the one street of that name near, if it is one.
INSERT INTO near
  SELECT k, arg_min(street_id, d) FILTER (housed), min(d) FILTER (housed), min(d) FILTER (housed), min(d) FILTER (housed)
  FROM (SELECT k, street_match, lat, lon, cy + cell // 3 - 1 AS cy, cx + cell % 3 - 1 AS cx FROM (SELECT *, unnest(range(9)) AS cell FROM b WHERE kindless AND line NOT IN (SELECT line FROM b SEMI JOIN near USING (k)))) c
  JOIN p ON p.bare = c.street_match AND p.cy = c.cy AND p.cx = c.cx, LATERAL (SELECT ${metres('c.lat', 'c.lon', 'p.lat', 'p.lon')} AS d)
  WHERE d <= ${BARE_STREET_M}
  GROUP BY k HAVING count(DISTINCT p.street_match) = 1 AND min(d) FILTER (housed) <= ${HOUSE_STREET_M};
CREATE TEMP TABLE placed AS
  SELECT b.k, b.line, b.official, b.number, b.lat, b.lon, n.street_id, n.house_d IS NOT NULL AS covered
  FROM (SELECT k, arg_min({'street_id': street_id, 'house_d': house_d}, (d, mid_d, street_id)) AS n FROM near GROUP BY k) JOIN b USING (k)
  QUALIFY row_number() OVER (PARTITION BY b.line ORDER BY b.reading) = 1;
CREATE TEMP TABLE known AS
  SELECT placed.k, any_value(covered) AS covered, min(${metres('placed.lat', 'placed.lon', 'h.lat', 'h.lon')}) AS off
  FROM placed JOIN written h ON h.street_id = placed.street_id AND h.number = placed.number GROUP BY placed.k;
-- Whether the businesses, and the list, agree with the register where it has the same house.
CREATE TEMP TABLE trusted AS
  SELECT official FROM (SELECT DISTINCT official FROM placed) LEFT JOIN (SELECT official, count(*) AS compared, count(*) FILTER (off <= ${AGREEING_M}) AS agreeing FROM known JOIN placed USING (k) WHERE known.covered GROUP BY official) USING (official)
  WHERE coalesce(compared, 0) < ${COMPARED_AT_LEAST} OR agreeing >= compared * ${AGREEING_SHARE};
-- Where the register lacks many of the numbers given on its own streets (#408).
CREATE TEMP TABLE gaps AS
  SELECT floor(lat * 20) AS ay, floor(lon * 20) AS ax FROM (
    SELECT any_value(p.lat) AS lat, any_value(p.lon) AS lon, bool_or(w.number IS NOT NULL) AS has
    FROM (SELECT street_id, regexp_extract(number, '^\\d+') AS number, any_value(lat) AS lat, any_value(lon) AS lon FROM placed WHERE covered AND NOT official GROUP BY 1, 2) p
    LEFT JOIN (SELECT DISTINCT street_id, number FROM written) w ON w.street_id = p.street_id AND w.number = p.number
    GROUP BY p.street_id, p.number)
  GROUP BY 1, 2 HAVING count(*) >= ${GAP_NUMBERS} AND count(*) FILTER (has) < count(*) * ${COMPLETE_SHARE};
CREATE TEMP TABLE houses AS
  SELECT street_id, number, bool_and(covered AND NOT official) AS in_gap, bool_or(official) AS official, any_value(mid_lat) AS lat, any_value(mid_lon) AS lon, count(*) FILTER (${metres('lat', 'lon', 'mid_lat', 'mid_lon')} <= ${AGREEING_M}) * 2 > count(*) AS together
  FROM (SELECT *, median(lat) OVER w AS mid_lat, median(lon) OVER w AS mid_lon
    FROM (SELECT placed.* FROM placed ANTI JOIN known USING (k) SEMI JOIN trusted USING (official) WHERE official OR NOT covered OR EXISTS (SELECT 1 FROM gaps WHERE ay = floor(placed.lat * 20) AND ax = floor(placed.lon * 20)) QUALIFY official = bool_or(official) OVER (PARTITION BY street_id, number)) WINDOW w AS (PARTITION BY street_id, number))
  GROUP BY street_id, number;
-- The houses both give, whichever of them is taken: where no register has houses this is what tells whether the streets are the right ones (#409).
CREATE TEMP TABLE both_give AS
  SELECT ${metres('a.lat', 'a.lon', 'o.lat', 'o.lon')} AS off
  FROM (SELECT street_id, number, median(lat) AS lat, median(lon) AS lon FROM placed WHERE NOT official GROUP BY 1, 2) a
  JOIN (SELECT street_id, number, median(lat) AS lat, median(lon) AS lon FROM placed WHERE official GROUP BY 1, 2) o USING (street_id, number);
COPY (SELECT (SELECT count(DISTINCT line) FROM b) AS read, (SELECT count(*) FROM placed) AS on_street, (SELECT count(*) FROM placed WHERE covered) AS covered,
  ${[false, true].map(official => `(SELECT count(*) FROM known JOIN placed USING (k) WHERE known.covered AND official = ${official}) AS ${official ? 'register_' : ''}compared, (SELECT count(*) FROM known JOIN placed USING (k) WHERE known.covered AND off <= ${AGREEING_M} AND official = ${official}) AS ${official ? 'register_' : ''}agreeing,`).join('\n  ')}
  (SELECT count(*) FROM both_give) AS given_by_both, (SELECT count(*) FROM both_give WHERE off <= ${AGREEING_M}) AS both_agreeing,
  (SELECT count(*) FROM houses WHERE together) AS houses, (SELECT count(*) FROM houses WHERE together AND official) AS register_houses, (SELECT count(*) FROM houses WHERE together AND in_gap) AS gap_houses, (SELECT count(*) FROM gaps) AS gap_areas, (SELECT count(*) FROM houses WHERE NOT together) AS apart) TO ${quoteSql(input.counts)} (FORMAT json);
COPY (
  SELECT street_id, number AS house_number, CAST(round(lat * 1e6) AS INTEGER) AS lat_e6, CAST(round(lon * 1e6) AS INTEGER) AS lng_e6, 'parcel' AS placement, ${input.registerSlug ? `CASE WHEN official THEN ${quoteSql(input.registerSlug)} ELSE ${quoteSql(input.slug)} END` : quoteSql(input.slug)} AS source
  FROM houses WHERE together
  ORDER BY street_id, number
) TO ${quoteSql(input.out)} (FORMAT parquet, COMPRESSION zstd);`
}

export function readBusinessReport(buildDir: string, country: string): BusinessHousesReport | null {
  const file = businessReportFile(buildDir, country)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as BusinessHousesReport : null
}

/** The match key of a street name in `country`: the search's own fold, so both sources' spellings meet. */
function streetMatcher(country: string): (street: string) => string {
  if (country === 'US') {
    const key = usStreetMatcher()
    return street => looseAmericanKey(key(street))
  }
  return street => looseStreetKey(country, street)
}

/** Builds a country's houses, or keeps those made from the same release, streets and settings. */
export async function buildBusinessHouses(options: { buildDir: string, country: string, overtureRelease: string, places?: string, register?: HouseRegister, extents?: RoadExtents }): Promise<{ skipped: boolean, report: BusinessHousesReport }> {
  const { buildDir, overtureRelease, register, extents } = options
  const country = assertCountry(options.country)
  const addresses = tier2InputFile(buildDir, country)
  const streetOnly = streetOnlyFile(buildDir, country)
  const inputs = { version: BUSINESS_HOUSES_VERSION, overtureRelease, slug: poiSourceSlug(country), addressesSha256: await sha256File(addresses), streetsSha256: await sha256File(streetOnly), ...register ? { registerSlug: register.slug, registerVersion: register.version, registerSha256: await sha256File(register.file) } : {}, ...extents ? { extentsSha256: extents.sha256 } : {} }
  const out = businessHousesFile(buildDir, country)
  const prior = readBusinessReport(buildDir, country)
  if (prior && existsSync(out) && prior.registerSlug === register?.slug && prior.extentsSha256 === extents?.sha256 && Object.entries(inputs).every(([key, value]) => prior[key as keyof typeof inputs] === value))
    return { skipped: true, report: prior }

  const dir = businessDir(buildDir, country)
  mkdirSync(dir, { recursive: true })
  rmSync(businessReportFile(buildDir, country), { force: true })
  const staged = join(dir, 'staged.parquet')
  const places = options.places ?? overturePlacesPath(overtureRelease)
  await duckdbExec(stageBusinessesSql({ places, country, out: staged }), { s3: places.startsWith('s3://') })

  // The fold is Bun's, never a SQL imitation: DuckDB lists the names, Bun gives each its key, DuckDB joins them back.
  const matches = join(dir, 'street-matches.ndjson')
  const matchKey = streetMatcher(country)
  const listed = [staged, ...register ? [register.file] : []]
  const wanted = new Set<string>()
  for await (const row of duckdbRows<{ street: string }>(listed.map(file => `SELECT street FROM read_parquet(${quoteSql(file)})`).join(' UNION ')))
    wanted.add(matchKey(row.street))
  const writer = freshWriter(matches)
  try {
    const names = [...listed, addresses, streetOnly].map(file => `SELECT street FROM read_parquet(${quoteSql(file)})`).join(' UNION ')
    for await (const row of duckdbRows<{ street: string }>(`SELECT DISTINCT street FROM (${names}) WHERE street IS NOT NULL AND street <> ''`)) {
      const key = matchKey(row.street)
      const bare = bareStreetKey(country, key)
      if (wanted.has(key) || (bare !== '' && wanted.has(bare)))
        writer.write(`${JSON.stringify({ street: row.street, street_match: key, bare })}\n`)
    }
  }
  finally {
    await writer.end()
  }

  const tmp = `${out}.tmp`
  const countsFile = join(dir, 'counts.json')
  rmSync(tmp, { force: true })
  await duckdbExec(joinBusinessesSql({ staged, ...register ? { register: register.file, registerSlug: register.slug } : {}, addresses, streetOnly, matches, slug: inputs.slug, twoNumbers: country === 'CZ' || country === 'SK', ...extents ? { extents: extents.file } : {}, out: tmp, counts: countsFile }))
  renameSync(tmp, out)
  const c = JSON.parse(readFileSync(countsFile, 'utf8')) as { read: number, on_street: number, covered: number, compared: number, agreeing: number, register_compared: number, register_agreeing: number, given_by_both: number, both_agreeing: number, houses: number, register_houses: number, gap_houses: number, gap_areas: number, apart: number }
  const counted = { read: Number(c.read), onStreet: Number(c.on_street), covered: Number(c.covered), compared: Number(c.compared), agreeing: Number(c.agreeing), registerCompared: Number(c.register_compared), registerAgreeing: Number(c.register_agreeing), givenByBoth: Number(c.given_by_both), bothAgreeing: Number(c.both_agreeing), houses: Number(c.houses), registerHouses: Number(c.register_houses), gapHouses: Number(c.gap_houses), gapAreas: Number(c.gap_areas), apart: Number(c.apart) }
  const report: BusinessHousesReport = { ...inputs, ...counted, builtAt: new Date().toISOString() }
  writeFileSync(businessReportFile(buildDir, country), `${JSON.stringify(report, null, 2)}\n`)
  for (const file of [staged, matches, countsFile]) rmSync(file, { force: true })
  return { skipped: false, report }
}
