/**
 * US Census TIGER/Line address ranges (#28), staged for interpolation.
 *
 *   <build>/tiger/country=US/ranges-staged.parquet  every usable range side, with its match key
 *   <build>/tiger/country=US/ranges.parquet         one row per range of an edge side, joined to a street id
 *   <build>/tiger/country=US/report.json            counts, the join rate and conflicts
 *
 * **Staging.** DuckDB's spatial extension reads each county's ADDRFEAT
 * shapefile straight from its zip and emits one row per side that has house
 * numbers. Bun then turns each row into a range:
 * - the lower number first, with the end of the line it belongs to;
 * - the side's parity (`odd`, `even` or `all`);
 * - its five-digit ZIP code;
 * - the street's match key, `canonicalText` under the US profile (the
 *   shared fold, with street types and directionals in one form, so
 *   `N Main St` meets `North Main Street`).
 *
 * A side that has no street name or no line is counted and dropped.
 *
 * **Numbers in two parts.** Hawaii's house numbers begin with the district (`94-432
 * Ukee St`), and those of Queens with the block. Where both ends of a side begin
 * alike, the range runs over the second part, and `prefix` (`94-`) keeps the
 * first; it is compared only with houses that begin with the same. Any other
 * side without whole numbers (`100A`) is staged as an edge that numbers 0 to
 * 0, for `StreetGaps.ts`, since its street is there, and is no range (#493).
 *
 * **Join.** A range belongs to the street document whose addresses (#34's
 * Tier 2 input, so split and merged streets keep their final ids) share its
 * match key and ZIP code. Where several do (one name in two localities of a
 * ZIP), the one whose points are nearest the range's midpoint wins. Many
 * address points carry no ZIP code, or the one across the road, so a range
 * that finds no street that way takes the one of its name with a point within
 * `SAME_STREET_M` of it (`by_place`). Failing that, a compass word in front may
 * be missing on one side: Utah's registers have `North Timpview Drive` for the
 * Census' `Timpview Dr`, and Nebraska's `Old Potash Highway` for `W Old Potash
 * Hwy`; and spaces may fall elsewhere (`Mc Cann Rd`, `D'onofrio Drive`).
 * What is still lost takes a street whose name differs only in its type
 * (`Tombstone Canyon`, `Red Tail Dr` for `Red Tail Rd`), if at least
 * `FITTING_NUMBERS` of its numbers there are the block's. Last comes the nearest
 * street within `LOOSER_NAME_M` that is its street by a looser name (#480),
 * for which the Census' own was left out: `Royal Port` takes the ranges of Royal Port Dr.
 * Two different compass words never meet: `N Main St` is not `S Main St`. A register
 * that calls both halves of a street `4th Street` has every number twice: a
 * number both `E 4th St` and `W 4th St` claim is not served. A side can have several
 * ranges (3200 to 3298 and 8800 to 9358), told apart by `part` (#494). One listed
 * under several names keeps the name that joins, so each range of a side appears once.
 *
 * **Conflicts.** A range conflicts with the address points it covers (same
 * street, a number inside the span, the side's parity) when a point lies
 * more than `CONFLICT_RADIUS_M` from where the range puts that number.
 * Conflicting ranges are flagged and counted, and not served when more than
 * `CONFLICT_SHARE` of their points are off.
 *
 * **Served.** The address store (#35) takes the ranges marked `served`: joined,
 * not refuted by their points, and covering numbers the street's own points do
 * not already bracket, or numbers in two parts, which are placed by their block
 * only. A block no longer than interpolation (#146) spans is
 * taken as it is; one of up to `CONFIRMED_BLOCK_M` once `CONFIRMING_POINTS`
 * address points lie where it puts them, in `pieces` that interpolation spans.
 * Measured with half the points of four counties hidden (IA, NC, WI, AZ), 95%
 * of the hidden numbers lie within 200 m of where a short block without a known
 * point puts them, 139 m or less for one its points confirm, 204 m with up to a
 * quarter of them off; 137 to 186 m for a confirmed block of 300 to 800 m,
 * against 367 m for one without a point there. A street without any known house
 * takes blocks of up to `UNKNOWN_STREET_BLOCK_M`: 95% of the houses in three counties
 * lie within 311 m of where those of 400 to 500 m put them, and 1.8 to 2.2 km
 * from the middle of their street (#493).
 */

import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { ROAD_NUMBER } from '../Search/numberedRoads'
import { profileFor } from '../Search/profiles/index'
import { MAX_NUMERIC_HOUSE_NUMBER, MAX_RANGE_SPAN } from '../Search/tier2/codec'
import { streetOnlyFile, tier2InputFile } from './Clustering'
import { duckdbExec, duckdbRows } from './duckdb'
import { freshWriter } from './sink'
import { STATE_BY_FIPS, TIGER_SOURCE_SLUG } from './sources/tiger'
import { meanSql, quoteSql, sha256File } from './Staging'
import { DIRECTIONS, looserNames, usStreetMatcher } from './UsStreetNames'

export { usStreetMatcher } from './UsStreetNames'

/** Bump when the staged or joined output changes for the same input. */
export const TIGER_RANGES_VERSION = 15

/** A covered address point farther than this from where the range puts its number is a conflict. */
export const CONFLICT_RADIUS_M = 150

/** The share of a range's points that may be off before it is no longer served. */
export const CONFLICT_SHARE = 0.25

/** How many of a block's numbers a street of another type must have on the spot to be its street. */
export const FITTING_NUMBERS = 2

/** A block longer than interpolation spans is served up to this length, once `CONFIRMING_POINTS` points lie where it puts them. */
export const CONFIRMED_BLOCK_M = 800
export const CONFIRMING_POINTS = 2
/** The same on a street without a single known house, as in Hawaii, where the other answer is the middle of the street. */
export const UNKNOWN_STREET_BLOCK_M = 500

/** A street of the range's name with a point this near its middle is its street, whatever their ZIP codes say. */
export const SAME_STREET_M = 300
/** A street that is there under a looser name (`looserNames`) runs on this far, as `StreetGaps.ts` takes it to when it leaves the Census' one out. */
export const LOOSER_NAME_M = 1500

export const TIGER_DROP_REASONS = ['no_street', 'too_large', 'no_geometry'] as const
export type TigerDropReason = typeof TIGER_DROP_REASONS[number]

export type RangeParity = 'odd' | 'even' | 'all'

export const tigerDir = (buildDir: string): string => join(buildDir, 'tiger', 'country=US')
export const stagedRangesFile = (buildDir: string): string => join(tigerDir(buildDir), 'ranges-staged.parquet')
export const rangesFile = (buildDir: string): string => join(tigerDir(buildDir), 'ranges.parquet')
export const tigerReportFile = (buildDir: string): string => join(tigerDir(buildDir), 'report.json')

/** One county's ADDRFEAT file on disk. */
export interface TigerCountyFile {
  /** Five-digit county FIPS code. */
  county: string
  /** The zip as downloaded. */
  path: string
}

/** A side of an ADDRFEAT record as DuckDB reads it. */
export interface RawRangeSide {
  tlid: string
  side: 'L' | 'R'
  street: string | null
  from_hn: string | null
  to_hn: string | null
  parity: string | null
  zip: string | null
  offset_flag: string | null
  start_lat: number | null
  start_lng: number | null
  end_lat: number | null
  end_lng: number | null
}

/** A staged range side. */
export interface StagedRange {
  tlid: string
  side: 'L' | 'R'
  state: string
  county: string
  street: string
  street_match: string
  zip: string | null
  /** What both numbers begin with (`94-` of `94-432` to `94-498`), or nothing. */
  prefix: string
  /** 0 to 0 on an edge whose numbers cannot be counted. */
  from_hn: number
  to_hn: number
  parity: RangeParity
  /** The point of `from_hn`, and of `to_hn`, in microdegrees. */
  start_lat_e6: number
  start_lng_e6: number
  end_lat_e6: number
  end_lng_e6: number
  /** TIGER's `OFFSET` flag: the range is set off the edge it is drawn on. */
  offset: boolean
}

const STAGED_COLUMNS = {
  tlid: 'VARCHAR',
  side: 'VARCHAR',
  state: 'VARCHAR',
  county: 'VARCHAR',
  street: 'VARCHAR',
  street_match: 'VARCHAR',
  zip: 'VARCHAR',
  prefix: 'VARCHAR',
  from_hn: 'BIGINT',
  to_hn: 'BIGINT',
  parity: 'VARCHAR',
  start_lat_e6: 'INTEGER',
  start_lng_e6: 'INTEGER',
  end_lat_e6: 'INTEGER',
  end_lng_e6: 'INTEGER',
  offset: 'BOOLEAN',
} as const

const columnsSpec = (columns: Readonly<Record<string, string>>): string =>
  `{${Object.entries(columns).map(([name, type]) => `${quoteSql(name)}: ${quoteSql(type)}`).join(', ')}}`

/** The DuckDB query that lists the numbered sides of one county's ADDRFEAT file. */
export function rangeSidesSql(file: TigerCountyFile): string {
  const shp = `${file.path.replace(/^.*\//, '').replace(/\.zip$/, '')}.shp`
  const source = `ST_Read(${quoteSql(`/vsizip/${file.path}/${shp}`)})`
  return `INSTALL spatial; LOAD spatial;
SELECT
  CAST(TLID AS VARCHAR) AS tlid, side, FULLNAME AS street, from_hn, to_hn, parity, zip, offset_flag,
  ST_Y(ST_StartPoint(geom)) AS start_lat, ST_X(ST_StartPoint(geom)) AS start_lng,
  ST_Y(ST_EndPoint(geom)) AS end_lat, ST_X(ST_EndPoint(geom)) AS end_lng
FROM (
  SELECT TLID, 'L' AS side, FULLNAME, LFROMHN AS from_hn, LTOHN AS to_hn, PARITYL AS parity, ZIPL AS zip, OFFSETL AS offset_flag, geom FROM ${source}
  UNION ALL
  SELECT TLID, 'R' AS side, FULLNAME, RFROMHN, RTOHN, PARITYR, ZIPR, OFFSETR, geom FROM ${source}
)
WHERE nullif(trim(from_hn), '') IS NOT NULL OR nullif(trim(to_hn), '') IS NOT NULL;`
}

const WHOLE = /^\d+$/
/** `94-432`: a district or block, and the number in it. */
const IN_TWO = /^([1-9]\d{0,2}-)(\d{1,6})$/

/** The parity of a side: TIGER's code when it has one, else what the two numbers share. */
export function rangeParity(code: string | null, low: number, high: number): RangeParity {
  const c = (code ?? '').trim().toUpperCase()
  if (c === 'O')
    return 'odd'
  if (c === 'E')
    return 'even'
  if (c === 'B')
    return 'all'
  if (low % 2 === high % 2)
    return low % 2 === 1 ? 'odd' : 'even'
  return 'all'
}

/**
 * One raw side as a staged range, or why it is dropped. `matchKey` turns a
 * street name into its match key (cached by the caller).
 */
export function stageRangeSide(raw: RawRangeSide, county: string, matchKey: (street: string) => string): StagedRange | TigerDropReason {
  const street = raw.street?.trim() ?? ''
  if (!street)
    return 'no_street'
  const fromText = raw.from_hn?.trim() || raw.to_hn?.trim() || ''
  const toText = raw.to_hn?.trim() || fromText
  const fromTwo = IN_TWO.exec(fromText)
  const toTwo = IN_TWO.exec(toText)
  const prefix = fromTwo && toTwo && fromTwo[1] === toTwo[1] && Number(toTwo[2]) > 0 ? fromTwo[1]! : ''
  const whole = WHOLE.test(fromText) && WHOLE.test(toText)
  // The Census has a few slips of ten digits (1711486399), which no address
  // store entry can hold as a number.
  if (whole && (Number(fromText) > MAX_NUMERIC_HOUSE_NUMBER || Number(toText) > MAX_NUMERIC_HOUSE_NUMBER))
    return 'too_large'
  if ([raw.start_lat, raw.start_lng, raw.end_lat, raw.end_lng].some(v => typeof v !== 'number' || !Number.isFinite(v)))
    return 'no_geometry'
  const from = prefix ? Number(fromTwo![2]) : whole ? Number(fromText) : 0
  const to = prefix ? Number(toTwo![2]) : whole ? Number(toText) : 0
  const e6 = (v: number | null): number => Math.round(v! * 1e6)
  // The lower number first, with the end of the line it belongs to.
  const reversed = from > to
  const zip = raw.zip?.trim() ?? ''
  return {
    tlid: raw.tlid,
    side: raw.side,
    state: STATE_BY_FIPS[county.slice(0, 2)] ?? '',
    county,
    street,
    street_match: matchKey(street),
    zip: /^\d{5}$/.test(zip) ? zip : null,
    prefix,
    from_hn: reversed ? to : from,
    to_hn: reversed ? from : to,
    parity: rangeParity(raw.parity, Math.min(from, to), Math.max(from, to)),
    start_lat_e6: e6(reversed ? raw.end_lat : raw.start_lat),
    start_lng_e6: e6(reversed ? raw.end_lng : raw.start_lng),
    end_lat_e6: e6(reversed ? raw.start_lat : raw.end_lat),
    end_lng_e6: e6(reversed ? raw.start_lng : raw.end_lng),
    offset: (raw.offset_flag ?? '').trim().toUpperCase() === 'Y',
  }
}

/** What is no name without the word after it: `Avenue E`, `County Rd E`, Utah's `400 S`. */
const NAMED_BY_COMPASS = /^(?:(?:[nsew] )?\d+|county rd|(?:us|state) hwy|\w+)$/

/**
 * A match key taken apart, to compare streets that are written with other
 * compass words: `name` has none and no spaces (`dunlapst` for `N Dunlap St`
 * and for Dunlap Street North), `compass` has them in order of the alphabet
 * (`e s` for East 15th Street South), and `bare` has no street type either.
 */
export function streetParts(key: string, streetTypes: Pick<ReadonlySet<string>, 'has'>): { name: string, bare: string, compass: string } {
  const road = ROAD_NUMBER.exec(key)?.[1]
  const words = key.split(' ').filter((word, i, all) => word !== 'and' || i === 0 || i === all.length - 1)
  const compass: string[] = []
  if (words.length > 1 && DIRECTIONS.has(words.at(-1)!)) {
    const rest = words.slice(0, -1).join(' ')
    if (!(NAMED_BY_COMPASS.test(rest) && (words.length > 2 || streetTypes.has(rest) || /^\d+$/.test(rest))))
      compass.push(words.pop()!)
  }
  if (words.length > 1 && DIRECTIONS.has(words[0]!) && !(words.length === 2 && streetTypes.has(words[1]!)))
    compass.push(words.shift()!)
  const name = words.join('')
  // The everyday types only: `Tombstone Canyon` is Tombstone Canyon Road.
  if (words.length > 1 && streetTypes.has(words.at(-1)!))
    words.pop()
  return { name, bare: road ? `road ${road}` : words.join(''), compass: [...new Set(compass)].sort().join(' ') }
}

/** Whether two `compass` columns can be one street's: the same words, or one side leaves some out. Two that differ are two streets. */
const compassFits = (a: string, b: string): string =>
  `(${a} = ${b} OR ${a} = '' OR ${b} = '' OR contains(' ' || ${a} || ' ', ' ' || ${b} || ' ') OR contains(' ' || ${b} || ' ', ' ' || ${a} || ' '))`

export interface TigerReport {
  tigerRangesVersion: number
  vintage: string
  /** USPS codes staged; empty for every state and territory. */
  states: string[]
  counties: number
  /** Numbered sides read, one per name of an edge. */
  sides: number
  staged: number
  /** Of those staged, the sides whose numbers cannot be counted. */
  uncounted: number
  dropped: Record<TigerDropReason, number>
  /** Set by the join; absent until it runs. */
  join?: TigerJoinReport
}

export interface TigerJoinReport {
  /** The clustered addresses the ranges were joined to. */
  addressesSha256: string
  /** The streets without address points (#270) the ranges were joined to, when the build has any. */
  streetOnlySha256: string | null
  /** The widest gap interpolation bridges, which decides what is served. */
  maxGapMeters: number
  /** Ranges of edge sides, each once whatever its names. */
  ranges: number
  /** Ranges with a five-digit ZIP code, the ones a street can be found for. */
  joinable: number
  joined: number
  /** joined / joinable. */
  joinRate: number
  /** The same by USPS state code, every state with a range. */
  states: Record<string, { joinable: number, joined: number, joinRate: number }>
  /** Of those joined, the ones found by their place: how many, and how they agree with the points they cover. */
  byPlace: { joined: number, withPoints: number, conflicted: number }
  /** Joined ranges covering at least one address point. */
  withPoints: number
  conflicted: number
  /** conflicted / withPoints. */
  conflictRate: number
  /** Ranges the address store takes. */
  served: number
}

export interface StageTigerOptions {
  buildDir: string
  vintage: string
  /** The USPS codes `files` cover; empty (the default) for all of them. */
  states?: readonly string[]
  files: readonly TigerCountyFile[]
  onProgress?: (fraction: number, message: string) => void | Promise<void>
}

/** Stages the ranges of every county file. Replaces an earlier staging and drops its join. */
export async function stageTigerRanges(options: StageTigerOptions): Promise<TigerReport> {
  const dir = tigerDir(options.buildDir)
  mkdirSync(dir, { recursive: true })
  const ndjson = join(dir, 'ranges-staged.ndjson')
  const out = stagedRangesFile(options.buildDir)
  const tmp = `${out}.tmp`
  const writer = freshWriter(ndjson)
  const matchKey = usStreetMatcher()
  const dropped = Object.fromEntries(TIGER_DROP_REASONS.map(reason => [reason, 0])) as Record<TigerDropReason, number>
  let sides = 0
  let staged = 0
  let uncounted = 0
  try {
    for (const [index, file] of options.files.entries()) {
      for await (const raw of duckdbRows<RawRangeSide>(rangeSidesSql(file))) {
        sides++
        const range = stageRangeSide(raw, file.county, matchKey)
        if (typeof range === 'string') {
          dropped[range]++
          continue
        }
        staged++
        if (range.to_hn === 0)
          uncounted++
        writer.write(`${JSON.stringify(range)}\n`)
      }
      await options.onProgress?.((index + 1) / options.files.length, `staged county ${file.county}`)
    }
  }
  finally {
    await writer.end()
  }
  rmSync(tmp, { force: true })
  await duckdbExec(`COPY (
  SELECT *, CAST(dense_rank() OVER (PARTITION BY tlid, side ORDER BY prefix, from_hn, to_hn, parity) AS INTEGER) AS part
  FROM read_json(${quoteSql(ndjson)}, format = 'newline_delimited', columns = ${columnsSpec(STAGED_COLUMNS)}) ORDER BY zip, street_match, tlid, side, part
) TO ${quoteSql(tmp)} (FORMAT parquet, COMPRESSION zstd);`)
  renameSync(tmp, out)
  rmSync(ndjson, { force: true })
  rmSync(rangesFile(options.buildDir), { force: true })
  const report: TigerReport = { tigerRangesVersion: TIGER_RANGES_VERSION, vintage: options.vintage, states: [...options.states ?? []].sort(), counties: options.files.length, sides, staged, uncounted, dropped }
  await Bun.write(tigerReportFile(options.buildDir), `${JSON.stringify(report, null, 2)}\n`)
  return report
}

/** Metres between two points given in degrees (equirectangular; exact enough at street scale). */
const metresSql = (lat1: string, lng1: string, lat2: string, lng2: string): string =>
  `111320.0 * sqrt(pow(${lat1} - ${lat2}, 2) + pow((${lng1} - ${lng2}) * cos(radians((${lat1} + ${lat2}) / 2)), 2))`

/** Grid cells, in degrees, at least `SAME_STREET_M` across anywhere in the United States, so the streets near a range are found by equality. */
const CELL_LAT = 0.005
const CELL_LNG = 0.01

/**
 * The statements that join staged ranges to the clustered streets and write
 * `out`. `streetOnly` holds the streets no address point names
 * (`streetOnlyFile`): an edge one of them was made from is its range, whatever
 * its name or ZIP code; any other range finds them like an address street.
 */
export function joinRangesSql(input: { staged: string, addresses: string, streetOnly?: string, matches: string, undirected: string, out: string, maxGapMeters: number }): string {
  const deg = (column: string): string => `(${column} / 1e6)`
  const midLat = `((${deg('r.start_lat_e6')} + ${deg('r.end_lat_e6')}) / 2)`
  const midLng = `((${deg('r.start_lng_e6')} + ${deg('r.end_lng_e6')}) / 2)`
  const t = `CASE WHEN b.to_hn > b.from_hn THEN (a.n - b.from_hn)::DOUBLE / (b.to_hn - b.from_hn) ELSE 0.5 END`
  const expectedLat = `(${deg('b.start_lat_e6')} + ${t} * (${deg('b.end_lat_e6')} - ${deg('b.start_lat_e6')}))`
  const expectedLng = `(${deg('b.start_lng_e6')} + ${t} * (${deg('b.end_lng_e6')} - ${deg('b.start_lng_e6')}))`
  return `
CREATE TEMP TABLE m AS SELECT * FROM read_json(${quoteSql(input.matches)}, format = 'newline_delimited', columns = {street: 'VARCHAR', street_match: 'VARCHAR'});
CREATE TEMP TABLE u AS SELECT * FROM read_json(${quoteSql(input.undirected)}, format = 'newline_delimited', columns = {street_match: 'VARCHAR', name: 'VARCHAR', bare: 'VARCHAR', compass: 'VARCHAR', gives: 'VARCHAR[]', asks: 'VARCHAR'});
CREATE TEMP TABLE a AS
  SELECT c.street_id, m.street_match, left(regexp_replace(coalesce(c.postcode, ''), '[^0-9]', '', 'g'), 5) AS zip,
    -- 94- and 432 of 94-432; neither where the number cannot be counted.
    CASE WHEN regexp_full_match(c.house_number, '[0-9]{1,15}') THEN '' WHEN regexp_full_match(c.house_number, '[1-9][0-9]{0,2}-[0-9]{1,6}') THEN regexp_extract(c.house_number, '^[0-9]+-') END AS prefix,
    CASE WHEN regexp_full_match(c.house_number, '[0-9]{1,15}|[1-9][0-9]{0,2}-[0-9]{1,6}') THEN CAST(regexp_extract(c.house_number, '[0-9]+$') AS BIGINT) END AS n,
    c.lat_e6 / 1e6 AS lat, c.lng_e6 / 1e6 AS lon
  FROM read_parquet(${quoteSql(input.addresses)}) c JOIN m ON m.street = c.street;
CREATE TEMP TABLE o AS
  ${input.streetOnly
    ? `SELECT c.street_id, c.source_slug, c.source_id, m.street_match, left(regexp_replace(coalesce(c.postcode, ''), '[^0-9]', '', 'g'), 5) AS zip, c.lat_e6 / 1e6 AS lat, c.lng_e6 / 1e6 AS lon
  FROM read_parquet(${quoteSql(input.streetOnly)}) c JOIN m ON m.street = c.street`
    : 'SELECT NULL::BIGINT AS street_id, NULL::VARCHAR AS source_slug, NULL::VARCHAR AS source_id, NULL::VARCHAR AS street_match, NULL::VARCHAR AS zip, NULL::DOUBLE AS lat, NULL::DOUBLE AS lon WHERE false'};
CREATE TEMP TABLE edges AS SELECT source_id AS tlid, min(street_id) AS street_id FROM o WHERE source_slug = ${quoteSql(TIGER_SOURCE_SLUG)} GROUP BY source_id;
CREATE TEMP TABLE s AS
  SELECT street_id, street_match, zip, ${meanSql('lat')} AS lat, ${meanSql('lon')} AS lon
  FROM (SELECT street_id, street_match, zip, lat, lon FROM a UNION ALL SELECT street_id, street_match, zip, lat, lon FROM o)
  WHERE length(zip) = 5 GROUP BY street_id, street_match, zip;
CREATE TEMP TABLE by_zip AS
  SELECT * EXCLUDE (d, rn) FROM (
    SELECT *, row_number() OVER (PARTITION BY tlid, side, part ORDER BY street_id IS NULL, d, street, street_id, zip, start_lat_e6, start_lng_e6) AS rn
    FROM (
      SELECT r.*, coalesce(edges.street_id, s.street_id) AS street_id,
        CASE WHEN edges.street_id IS NOT NULL THEN 0 WHEN s.street_id IS NULL THEN NULL ELSE ${metresSql(midLat, midLng, 's.lat', 's.lon')} END AS d
      FROM read_parquet(${quoteSql(input.staged)}) r
      -- Equalities only: with any other condition DuckDB compares every range with every street.
      LEFT JOIN edges ON edges.tlid = r.tlid
      LEFT JOIN s ON s.street_match = r.street_match AND s.zip = r.zip
      WHERE r.to_hn > 0
    )
  ) WHERE rn = 1;
CREATE TEMP TABLE lost AS
  SELECT r.tlid, r.side, r.part, r.street, r.street_match, u.name, u.bare, u.compass, u.asks, r.prefix, r.from_hn, r.to_hn, r.parity, ${midLat} AS lat, ${midLng} AS lon
  FROM read_parquet(${quoteSql(input.staged)}) r JOIN u ON u.street_match = r.street_match
  ANTI JOIN (SELECT tlid, side, part FROM by_zip WHERE street_id IS NOT NULL) j ON j.tlid = r.tlid AND j.side = r.side AND j.part = r.part
  WHERE r.to_hn > 0;
-- The points of the streets those could be, one for each 50 metres or so.
CREATE TEMP TABLE near AS
  SELECT q.street_id, q.street_match, u.name, u.compass, ${meanSql('q.lat')} AS lat, ${meanSql('q.lon')} AS lon, CAST(floor(${meanSql('q.lat')} / ${CELL_LAT}) AS INTEGER) AS cy, CAST(floor(${meanSql('q.lon')} / ${CELL_LNG}) AS INTEGER) AS cx
  FROM (SELECT street_id, street_match, lat, lon FROM a UNION ALL SELECT street_id, street_match, lat, lon FROM o) q
  JOIN u ON u.street_match = q.street_match
  SEMI JOIN (SELECT DISTINCT name FROM lost) l ON l.name = u.name
  GROUP BY q.street_id, q.street_match, u.name, u.compass, floor(q.lat * 2000), floor(q.lon * 2000);
CREATE TEMP TABLE found AS
  SELECT tlid, side, part, street, street_match, street_id, one_sided AS undirected FROM (
    SELECT *, row_number() OVER (PARTITION BY tlid, side, part ORDER BY one_sided, NOT same, d, street_id, street) AS rn
    FROM (
      SELECT c.tlid, c.side, c.part, c.street, c.street_match, near.street_id, near.street_match = c.street_match AS same, near.compass <> c.compass AS one_sided, ${metresSql('c.lat', 'c.lon', 'near.lat', 'near.lon')} AS d
      FROM (
        SELECT * EXCLUDE (cell), CAST(floor(lat / ${CELL_LAT}) AS INTEGER) + cell // 3 - 1 AS cy, CAST(floor(lon / ${CELL_LNG}) AS INTEGER) + cell % 3 - 1 AS cx
        FROM (SELECT *, unnest(range(9)) AS cell FROM lost)
      ) c JOIN near ON near.name = c.name AND near.cy = c.cy AND near.cx = c.cx
      WHERE ${compassFits('near.compass', 'c.compass')}
    ) WHERE d <= ${SAME_STREET_M}
  ) WHERE rn = 1;
CREATE TEMP TABLE fitted AS
  SELECT tlid, side, part, street, street_match, street_id, true AS undirected FROM (
    SELECT *, row_number() OVER (PARTITION BY tlid, side, part ORDER BY numbers DESC, street_id, street) AS rn
    FROM (
      SELECT c.tlid, c.side, c.part, c.street, c.street_match, p.street_id, count(DISTINCT p.n) AS numbers
      FROM (
        SELECT * EXCLUDE (cell), CAST(floor(lat / ${CELL_LAT}) AS INTEGER) + cell // 3 - 1 AS cy, CAST(floor(lon / ${CELL_LNG}) AS INTEGER) + cell % 3 - 1 AS cx
        FROM (SELECT *, unnest(range(9)) AS cell FROM lost ANTI JOIN found USING (tlid, side, part))
      ) c JOIN (
        SELECT a.street_id, u.bare, u.compass, a.prefix, a.n, a.lat, a.lon, CAST(floor(a.lat / ${CELL_LAT}) AS INTEGER) AS cy, CAST(floor(a.lon / ${CELL_LNG}) AS INTEGER) AS cx
        FROM a JOIN u ON u.street_match = a.street_match SEMI JOIN (SELECT DISTINCT bare FROM lost) l ON l.bare = u.bare
        WHERE a.n IS NOT NULL
      ) p ON p.bare = c.bare AND p.prefix = c.prefix AND p.cy = c.cy AND p.cx = c.cx
      WHERE p.n BETWEEN c.from_hn AND c.to_hn AND (c.parity = 'all' OR (c.parity = 'odd') = (p.n % 2 = 1))
        AND ${compassFits('p.compass', 'c.compass')}
        AND ${metresSql('c.lat', 'c.lon', 'p.lat', 'p.lon')} <= ${SAME_STREET_M}
      GROUP BY ALL
    ) WHERE numbers >= ${FITTING_NUMBERS}
  ) WHERE rn = 1;
-- The points of the streets that go by a looser name, one for each 200 metres or so.
CREATE TEMP TABLE looser AS
  SELECT street_id, name, ${meanSql('lat')} AS lat, ${meanSql('lon')} AS lon, CAST(floor(${meanSql('lat')} / ${3 * CELL_LAT}) AS INTEGER) AS cy, CAST(floor(${meanSql('lon')} / ${3 * CELL_LNG}) AS INTEGER) AS cx
  FROM (
    SELECT q.street_id, unnest(u.gives) AS name, q.lat, q.lon
    FROM (SELECT street_id, street_match, lat, lon FROM a UNION ALL SELECT street_id, street_match, lat, lon FROM o) q JOIN u ON u.street_match = q.street_match
  ) SEMI JOIN (SELECT DISTINCT asks AS name FROM lost) l USING (name)
  GROUP BY street_id, name, floor(lat * 500), floor(lon * 500);
CREATE TEMP TABLE by_looser AS
  SELECT tlid, side, part, street, street_match, street_id, true AS undirected FROM (
    SELECT *, row_number() OVER (PARTITION BY tlid, side, part ORDER BY d, street_id, street) AS rn
    FROM (
      SELECT c.tlid, c.side, c.part, c.street, c.street_match, p.street_id, ${metresSql('c.lat', 'c.lon', 'p.lat', 'p.lon')} AS d
      FROM (
        SELECT * EXCLUDE (cell), CAST(floor(lat / ${3 * CELL_LAT}) AS INTEGER) + cell // 3 - 1 AS cy, CAST(floor(lon / ${3 * CELL_LNG}) AS INTEGER) + cell % 3 - 1 AS cx
        FROM (SELECT *, unnest(range(9)) AS cell FROM lost ANTI JOIN found USING (tlid, side, part) ANTI JOIN fitted USING (tlid, side, part))
      ) c JOIN looser p ON p.name = c.asks AND p.cy = c.cy AND p.cx = c.cx
    ) WHERE d <= ${LOOSER_NAME_M}
  ) WHERE rn = 1;
CREATE TEMP TABLE best AS
  SELECT b.* REPLACE (coalesce(b.street_id, f.street_id) AS street_id, coalesce(f.street, b.street) AS street, coalesce(f.street_match, b.street_match) AS street_match),
    f.street_id IS NOT NULL AS by_place, coalesce(f.undirected, false) AS undirected
  FROM by_zip b LEFT JOIN (SELECT tlid, side, part, street, street_match, street_id, undirected FROM found UNION ALL SELECT * FROM fitted UNION ALL SELECT * FROM by_looser) f ON f.tlid = b.tlid AND f.side = b.side AND f.part = b.part;
CREATE TEMP TABLE twice AS
  SELECT DISTINCT b.tlid, b.side, b.part FROM best b JOIN best o ON o.street_id = b.street_id
  WHERE b.undirected AND o.street_match <> b.street_match AND o.prefix = b.prefix
    AND b.from_hn <= o.to_hn AND b.to_hn >= o.from_hn AND (b.parity = 'all' OR o.parity = 'all' OR b.parity = o.parity);
CREATE TEMP TABLE conf AS
  SELECT b.tlid, b.side, b.part, count(*) AS points,
    count(*) FILTER (WHERE ${metresSql(expectedLat, expectedLng, 'a.lat', 'a.lon')} > ${CONFLICT_RADIUS_M}) AS conflicts
  FROM best b JOIN a ON a.street_id = b.street_id AND a.prefix = b.prefix
  WHERE a.n BETWEEN b.from_hn AND b.to_hn
    AND (b.parity = 'all' OR (b.parity = 'odd') = (a.n % 2 = 1))
  GROUP BY b.tlid, b.side, b.part;
-- What each side of a street lacks: the numbers before its first point, after
-- its last, and between two points interpolation may not bridge. A chord of
-- half the limit counts as unbridgeable, since the street may bend.
CREATE TEMP TABLE p AS
  SELECT street_id, prefix, n % 2 AS odd, n, ${meanSql('lat')} AS lat, ${meanSql('lon')} AS lon
  FROM a WHERE n > 0
  GROUP BY ALL;
CREATE TEMP TABLE gaps AS
  SELECT street_id, prefix, odd, lo, n AS hi FROM (
    SELECT street_id, prefix, odd, n, lag(n) OVER w AS lo,
      ${metresSql('lat', 'lon', 'lag(lat) OVER w', 'lag(lon) OVER w')} AS apart
    FROM p WINDOW w AS (PARTITION BY street_id, prefix, odd ORDER BY n)
  ) WHERE lo IS NULL OR apart > ${input.maxGapMeters / 2}
  UNION ALL
  SELECT street_id, prefix, odd, max(n), NULL FROM p GROUP BY street_id, prefix, odd;
CREATE TEMP TABLE fills AS
  SELECT DISTINCT b.tlid, b.side, b.part
  FROM best b
  JOIN (VALUES (0), (1)) parity(odd) ON b.parity = 'all' OR (b.parity = 'odd') = (parity.odd = 1)
  LEFT JOIN gaps g ON g.street_id = b.street_id AND g.prefix = b.prefix AND g.odd = parity.odd
  WHERE b.street_id IS NOT NULL
    AND (b.prefix <> '' OR g.street_id IS NULL OR (b.from_hn < coalesce(g.hi, b.from_hn + 1) AND b.to_hn > coalesce(g.lo, -1)));
COPY (
  SELECT * EXCLUDE (metres, placeable, unknown), CAST(greatest(1, ceil(metres / ${input.maxGapMeters})) AS INTEGER) AS pieces,
    placeable AND conflicts <= points * ${CONFLICT_SHARE}
      AND (metres <= ${input.maxGapMeters}
        -- Each piece needs two numbers to run between.
        OR (((metres <= ${CONFIRMED_BLOCK_M} AND points - conflicts >= ${CONFIRMING_POINTS}) OR (metres <= ${UNKNOWN_STREET_BLOCK_M} AND unknown))
          AND (to_hn - from_hn) // (CASE WHEN parity = 'all' THEN 1 ELSE 2 END) + 1 >= 2 * ceil(metres / ${input.maxGapMeters}))) AS served
  FROM (SELECT b.* EXCLUDE (street_match, undirected), coalesce(c.points, 0) AS points, coalesce(c.conflicts, 0) AS conflicts, coalesce(c.conflicts, 0) > 0 AS conflict,
    ${metresSql(deg('b.start_lat_e6'), deg('b.start_lng_e6'), deg('b.end_lat_e6'), deg('b.end_lng_e6'))} AS metres, known.street_id IS NULL AS unknown,
    f.tlid IS NOT NULL AND twice.tlid IS NULL AND b.from_hn > 0 AND b.to_hn > b.from_hn AND b.to_hn - b.from_hn <= ${MAX_RANGE_SPAN} AS placeable
  FROM best b LEFT JOIN conf c USING (tlid, side, part) LEFT JOIN fills f USING (tlid, side, part) LEFT JOIN twice USING (tlid, side, part)
    LEFT JOIN (SELECT DISTINCT street_id FROM a) known ON known.street_id = b.street_id)
  ORDER BY street_id NULLS LAST, from_hn, tlid, side, part
) TO ${quoteSql(input.out)} (FORMAT parquet, COMPRESSION zstd);`
}

/**
 * Joins the staged ranges to the clustered US streets of the same build and
 * writes `ranges.parquet`, adding the join's counts to the report.
 */
export async function joinTigerRanges(buildDir: string, options: { maxGapMeters?: number } = {}): Promise<TigerReport> {
  const reportPath = tigerReportFile(buildDir)
  const staged = stagedRangesFile(buildDir)
  if (!existsSync(staged) || !existsSync(reportPath))
    throw new Error(`No staged TIGER ranges in ${tigerDir(buildDir)}: stage them first`)
  const addresses = tier2InputFile(buildDir, 'US')
  if (!existsSync(addresses))
    throw new Error(`No clustered US addresses at ${addresses}: cluster the US first (#34)`)
  const streetOnly = existsSync(streetOnlyFile(buildDir, 'US')) ? streetOnlyFile(buildDir, 'US') : undefined
  const maxGapMeters = options.maxGapMeters ?? Number(config.mapshq.resolve.maxInterpolationGapMeters)
  const report = await Bun.file(reportPath).json() as TigerReport
  const dir = tigerDir(buildDir)

  // The fold is Bun's, never a SQL imitation: DuckDB lists the distinct
  // street names, Bun gives each its match key, DuckDB joins them back.
  const matches = join(dir, 'street-matches.ndjson')
  const matchKey = usStreetMatcher()
  const writer = freshWriter(matches)
  const keys = new Set<string>()
  try {
    for await (const row of duckdbRows<{ street: string }>(`SELECT DISTINCT street FROM read_parquet([${[addresses, ...streetOnly ? [streetOnly] : []].map(quoteSql).join(', ')}], union_by_name = true) WHERE street IS NOT NULL AND street <> ''`)) {
      const key = matchKey(row.street)
      keys.add(key)
      writer.write(`${JSON.stringify({ street: row.street, street_match: key })}\n`)
    }
  }
  finally {
    await writer.end()
  }
  for await (const row of duckdbRows<{ street_match: string }>(`SELECT DISTINCT street_match FROM read_parquet(${quoteSql(staged)})`))
    keys.add(row.street_match)
  const undirected = join(dir, 'street-undirected.ndjson')
  const { streetTypes } = profileFor('US')!
  const undirectedWriter = freshWriter(undirected)
  try {
    for (const key of keys) {
      undirectedWriter.write(`${JSON.stringify({ street_match: key, ...streetParts(key, streetTypes), ...looserNames(key) })}\n`)
    }
  }
  finally {
    await undirectedWriter.end()
  }

  const out = rangesFile(buildDir)
  const tmp = `${out}.tmp`
  rmSync(tmp, { force: true })
  await duckdbExec(joinRangesSql({ staged, addresses, ...streetOnly ? { streetOnly } : {}, matches, undirected, out: tmp, maxGapMeters }))
  renameSync(tmp, out)
  rmSync(matches, { force: true })
  rmSync(undirected, { force: true })

  let counts: { ranges: number, joinable: number, joined: number, with_points: number, conflicted: number, served: number, place: number, place_points: number, place_conflicts: number } | undefined
  for await (const row of duckdbRows<typeof counts>(`SELECT count(*) AS ranges, count(*) FILTER (WHERE zip IS NOT NULL) AS joinable, count(street_id) FILTER (WHERE zip IS NOT NULL) AS joined, count(*) FILTER (WHERE points > 0) AS with_points, count(*) FILTER (WHERE conflict) AS conflicted, count(*) FILTER (WHERE served) AS served, count(*) FILTER (WHERE by_place) AS place, count(*) FILTER (WHERE by_place AND points > 0) AS place_points, count(*) FILTER (WHERE by_place AND conflict) AS place_conflicts FROM read_parquet(${quoteSql(out)})`))
    counts = row
  const c = counts ?? { ranges: 0, joinable: 0, joined: 0, with_points: 0, conflicted: 0, served: 0, place: 0, place_points: 0, place_conflicts: 0 }
  const ratio = (a: number, b: number): number => (b > 0 ? Math.round((a / b) * 10_000) / 10_000 : 0)
  const states: TigerJoinReport['states'] = {}
  for await (const row of duckdbRows<{ state: string, joinable: number, joined: number }>(`SELECT state, count(*) FILTER (WHERE zip IS NOT NULL) AS joinable, count(street_id) FILTER (WHERE zip IS NOT NULL) AS joined FROM read_parquet(${quoteSql(out)}) GROUP BY state ORDER BY state`))
    states[row.state] = { joinable: Number(row.joinable), joined: Number(row.joined), joinRate: ratio(Number(row.joined), Number(row.joinable)) }
  report.join = {
    addressesSha256: await sha256File(addresses),
    streetOnlySha256: streetOnly ? await sha256File(streetOnly) : null,
    maxGapMeters,
    ranges: Number(c.ranges),
    joinable: Number(c.joinable),
    joined: Number(c.joined),
    joinRate: ratio(Number(c.joined), Number(c.joinable)),
    states,
    byPlace: { joined: Number(c.place), withPoints: Number(c.place_points), conflicted: Number(c.place_conflicts) },
    withPoints: Number(c.with_points),
    conflicted: Number(c.conflicted),
    conflictRate: ratio(Number(c.conflicted), Number(c.with_points)),
    served: Number(c.served),
  }
  await Bun.write(reportPath, `${JSON.stringify(report, null, 2)}\n`)
  return report
}

/** What a build's ranges must have been made from to be kept: the same code, vintage, addresses and gap, for every state. */
export async function currentTigerRanges(buildDir: string, vintage: string): Promise<{ staged: boolean, joined: boolean, report: TigerReport | null }> {
  const path = tigerReportFile(buildDir)
  const report = existsSync(path) ? await Bun.file(path).json() as TigerReport : null
  const staged = !!report && report.tigerRangesVersion === TIGER_RANGES_VERSION && report.vintage === vintage
    && report.states.length === 0 && existsSync(stagedRangesFile(buildDir))
  const joined = staged && !!report.join && existsSync(rangesFile(buildDir))
    && report.join.maxGapMeters === Number(config.mapshq.resolve.maxInterpolationGapMeters)
    && report.join.addressesSha256 === await sha256File(tier2InputFile(buildDir, 'US'))
    && report.join.streetOnlySha256 === (existsSync(streetOnlyFile(buildDir, 'US')) ? await sha256File(streetOnlyFile(buildDir, 'US')) : null)
  return { staged, joined, report }
}
