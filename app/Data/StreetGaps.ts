/**
 * Streets without address points (#270): the United States streets that no
 * approved address register names, taken from the Census Bureau's address
 * ranges (ADR 0003, point 8; licence row S34).
 *
 * A street exists in the index because an address point names it. Nevada,
 * Michigan, Mississippi, New Hampshire and Hawaii publish hardly any under
 * terms we may use, so nothing in Las Vegas or Detroit could be found. TIGER/Line
 * lists every street edge that has house numbers, with its name and its
 * ZIP codes. Hawaii's numbers begin with the district (`94-432 Ukee St`), which
 * makes no range, but a street all the same (#493).
 *
 * The step runs after the address sources are staged and before conflation:
 *
 *   <build>/tiger/country=US/street-gaps.parquet   edges of streets no address names
 *   <build>/stage/country=US/tiger-streets.parquet  the same as staged rows, without a number
 *
 * From there they are street-only rows like Great Britain's (OS Open Names,
 * #26): one document per street with `n_addr: 0`, a neighbour of the same name
 * merged into it by its cells.
 *
 * **Covered.** An edge is left out when address points already give its street,
 * under any of the names the Census lists it by:
 * 1. the same name in the same ZIP code;
 * 2. the same name in the same or a touching cell of about `NAME_CELL_KM`, for
 *    registers without ZIP codes and streets along a ZIP code's edge;
 * 3. nearly the same name (a compass word or the street type missing) in the
 *    same or a touching cell of about `NEAR_CELL_KM`: the register's `Hardee`
 *    is the Census' `N Hardee St`;
 * 4. the same name but for a street type only one of them has, or for the
 *    county's or state's word before a road's number, in the same or a touching
 *    cell of about `NAME_CELL_KM`: `Royal Port` is Royal Port Drive, Utah's
 *    `S 100 East St` is South 100 East, `Co Rd 13` is Road 13 (#480);
 * 5. in the same or a touching cell of that size, the same name with a compass
 *    word that only one of them has (`Peyton Hwy`, North Peyton Highway), and
 *    a numbered road written in another order or with its kind shortened
 *    (`E 475 N` is East County Road 475 North, `Fr 2256` Farm Road 2256, #490);
 * 6. with a house of the register's street in the same or a touching cell of
 *    about `NEAR_CELL_KM`, the same name with another type, a space more or
 *    less, or one letter that differs: `Harvard St`, Harvard Avenue (#490).
 *    A court, a terrace or a place is no other type of a street or an avenue:
 *    Boston's Paris Court is off Paris Street.
 *
 * Names are compared by match key (`usStreetMatcher`), so `5th Ave` is `5 Avenue`.
 * When in doubt an edge is left out: a street missing from a list is better
 * than the same street in it twice.
 *
 * **Types.** Santa Cruz County's register has `Brommer` and no word of a street,
 * so nobody found a house by the name on its sign. Where the Census knows one
 * street near a register's by that name, with one type, a row at the register's
 * own houses says so, in the register's town, and conflation joins the two
 * (`joinStreetTypes`, #480). Where the Census has the bare name as well, or two
 * types of it, the register's name stays.
 *
 * **Names.** Most edges of a numbered road carry its number and what people
 * call it (`State Hwy 73`, `Evergreen Pkwy`). The street gets the one that is
 * not a road number, and is also found by the other.
 *
 * **City.** The municipality or census-designated place the edge lies in. An
 * edge in none is keyed by its ZIP code, like an address whose register names
 * no city.
 */

import type { PlaceFile } from './LocalityTable'
import type { StageReport } from './Staging'
import type { SourceMapping } from './sources'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { ROAD_NUMBER } from '../Search/numberedRoads'
import { profileFor } from '../Search/profiles/index'
import { duckdbExec, duckdbRows } from './duckdb'
import { municipalName, placeAreasSql } from './LocalityTable'
import { freshWriter } from './sink'
import { SourceMappingError, US_NAMELESS_STREET } from './sources'
import { TIGER_SOURCE_SLUG } from './sources/tiger'
import { supersededSources } from './SourcePriority'
import { meanSql, quoteSql, sha256File, stageCountry, stageDir, stagedFile, stageReportFile } from './Staging'
import { stagedRangesFile, tigerDir } from './TigerRanges'
import { DIRECTIONS as COMPASS, looserNames, MORE_TYPES, TYPE_ROW, typeForms, usStreetMatcher } from './UsStreetNames'

/** Bump when the gaps change for the same input. */
export const STREET_GAPS_VERSION = 6

/** The same name within about this distance is the same street. */
export const NAME_CELL_KM = 1.5

/** Nearly the same name within about this distance is the same street. */
export const NEAR_CELL_KM = 0.2

const VERSION_KEY = 'tiger_vintage'

/** The staged rows' mapping. Not in `SOURCE_MAPPINGS`: it reads what the other mappings staged, so it runs after them (`StageStreetGapsJob`). */
export const TIGER_STREETS_MAPPING: SourceMapping = {
  name: 'tiger-streets',
  providers: ['tiger'],
  slugs: [TIGER_SOURCE_SLUG],
  input: () => {
    throw new SourceMappingError('tiger-streets stages the file findStreetGaps writes; pass it as input')
  },
  s3: false,
  inputColumns: { tlid: 'VARCHAR', street: 'VARCHAR', street_alt: 'VARCHAR', state: 'VARCHAR', place: 'VARCHAR', postal_city: 'VARCHAR', zip: 'VARCHAR', lat: 'DOUBLE', lon: 'DOUBLE' },
  sourceSlugs: country => country.toUpperCase() === 'US' ? [{ pattern: TIGER_SOURCE_SLUG, slug: TIGER_SOURCE_SLUG }] : [],
  // The Census also has the roads of a plan by its phase: `Proposed Timberlake A`.
  namelessStreets: { US: `${US_NAMELESS_STREET}|^PROPOSED ` },
  checkSchemaVersion: (metadata) => {
    const version = metadata[VERSION_KEY]
    if (!version)
      throw new SourceMappingError('Street gaps have no vintage in their metadata; stage the file findStreetGaps writes')
    return version
  },
}

export const streetGapsFile = (buildDir: string): string => join(tigerDir(buildDir), 'street-gaps.parquet')
export const streetGapsReportFile = (buildDir: string): string => join(tigerDir(buildDir), 'street-gaps.json')

export interface StreetNameKeys {
  /** The match key ranges and addresses are joined by. */
  key: string
  /** The key without the compass words around the name. */
  near: string
  /** `near` without its street type. */
  bare: string
  /** Whether the name is a road number (`US Hwy 60`, `I- 95`, `Co Rd 12`). */
  numbered: boolean
  /** The looser names an address's street answers to. */
  gives: string[]
  /** The looser names an edge is found by among them. */
  asks: string[]
  /** The name's words in one, without compass words and type. Null for a number, a letter or a short name, which many streets share. */
  alike: string | null
  /** `alike` behind the kind of street its type makes it. */
  sort: string | null
  /** Its type, empty without one. */
  type: string
  /** The name of a street that may have lost its type, null where nothing is missing. */
  lacking: string | null
  /** What a register calls it that leaves the type out. */
  typeless: string[]
}

/** Utah's `South 100 East` is a whole name, which the Census writes `S 100 East St`. */
const GRID_STREET = /^(?:[nsew]{1,2} )?\d+ [nsew]{1,2}$/

const KINDS: readonly [kind: string, name: RegExp][] = [
  ['private', /^(?:private|pvt|pr)(?: (?:rd|dr))? (\d+[a-z]?)$|^(\d+[a-z]?) (?:private|pvt) (?:rd|dr)$/],
  // Lee County, Alabama, calls its roads by its own name.
  ['county', /^(?:county|co|cr|lee)(?: (?:rd|hwy|ln))? (\d+[a-z]?)$|^(?:lee|cr) (\d+[a-z]?) rd$/],
  // Oklahoma's section lines, `N2980 Rd` by its other name.
  ['section', /^(?:(?:county|co) st|cs) (\d+[a-z]?)$/],
  ['farm', /^(?:farm rd|fr) (\d+[a-z]?)$/],
  ['township', /^(?:township|twp) rd (\d+[a-z]?)$/],
  // A country's and a state's may have one number in one town.
  ['us', /^us hwy (\d+[a-z]?)$/],
  ['state', /^state hwy (\d+[a-z]?)$/],
  ['main', /^(?:hwy|rte) (\d+[a-z]?)$/],
]
/** What a short street off another of its name is called. */
const SIDE_TYPES: ReadonlySet<string> = new Set(['aly', 'cir', 'cove', 'ct', 'pl', 'sq', 'ter'])
/** Which types the Census and a register take for one another: `Bruce Cir`, Bruce Court; but Concord Place is not Concord Square. */
function sortOf(type: string): string {
  if (type === 'cir' || type === 'ct')
    return 'court'
  return SIDE_TYPES.has(type) ? type : 'through'
}
/** Indiana's `E 475 N`: the road 475 north of the county's middle, on its east side. */
const COUNTY_GRID = /^(?:[nsew] )?(\d+) ([nsew])$/

/**
 * A numbered road by its kind and number, whatever the order of the words. The compass word in front says which part of the
 * road it is, and the one behind which road: a county has 100 North and 100 East, and they cross.
 */
function numberedRoad(key: string): { gives: string[], asks: string[] } {
  const grid = COUNTY_GRID.exec(key)
  if (grid)
    return { gives: [], asks: [`county ${grid[1]} ${grid[2]}`, `county ${grid[1]}`] }
  const words = key.split(' ')
  if (words.length > 2 && COMPASS.has(words[0]!))
    words.shift()
  const behind = words.length > 2 && COMPASS.has(words.at(-1)!) ? words.pop()! : ''
  for (const [kind, name] of KINDS) {
    const found = name.exec(words.join(' '))
    if (!found)
      continue
    const road = `${kind} ${found[1] ?? found[2]}`
    return behind
      ? { gives: [`${road} ${behind}`, `any ${road}`], asks: [`${road} ${behind}`, road] }
      : { gives: [road, `any ${road}`], asks: [`any ${road}`] }
  }
  return { gives: [], asks: [] }
}

/** Gives a US street name the keys it is compared by. */
export function usStreetKeys(): (street: string) => StreetNameKeys {
  const profile = profileFor('US')!
  const match = usStreetMatcher()
  return (street) => {
    const key = match(street)
    const words = key.split(' ')
    // `N Main St NW` is `main st`; `North St` keeps its name.
    const isType = (word: string | undefined): boolean => word !== undefined && profile.streetTypes.has(word)
    if (words.length > 1 && COMPASS.has(words.at(-1)!))
      words.pop()
    if (words.length > 1 && COMPASS.has(words[0]!) && !(words.length === 2 && isType(words[1])))
      words.shift()
    const near = words.join(' ')
    const bare = words.length > 1 && isType(words.at(-1)) ? words.slice(0, -1).join(' ') : near
    // One road has several numbers' names (`Highway 60`, `US 60`): nearby, the number alone tells.
    const road = ROAD_NUMBER.exec(key)?.[1]
    const { bare: lacking, typeless } = typeForms(key)
    const looser = looserNames(key)
    const numbers = numberedRoad(key)
    // One of two that differ by a compass word has none: North and South Main Street are two halves of a town.
    const compass = road || GRID_STREET.test(key)
      ? { gives: [], asks: [] }
      : near === key ? { gives: [`whole ${near}`, `either ${near}`], asks: [`either ${near}`] } : { gives: [`either ${near}`], asks: [`whole ${near}`] }
    const nameOnly = near === bare && MORE_TYPES.has(words.at(-1)!) ? words.slice(0, -1).join(' ') : bare
    const alike = road || /\d/.test(nameOnly) ? '' : nameOnly.replaceAll(' ', '')
    const type = near.slice(nameOnly.length).trim()
    return {
      lacking: lacking === undefined || road || GRID_STREET.test(lacking) ? null : lacking,
      typeless,
      key,
      ...road ? { near: `road ${road}`, bare: `road ${road}`, numbered: true } : { near, bare, numbered: false },
      gives: [...looser.gives, ...compass.gives, ...numbers.gives],
      asks: [looser.asks, ...compass.asks, ...numbers.asks],
      alike: alike.length > 3 ? alike : null,
      sort: alike.length > 3 ? `${sortOf(type)} ${alike}` : null,
      type,
    }
  }
}

/**
 * A plain grid with columns of one width in degrees, right at 45 degrees north:
 * cells of neighbouring rows line up, which looking up the eight around one needs.
 */
const cell = (km: number, lat: string, lon: string): { x: string, y: string } => {
  const deg = km / 111.32
  return { y: `CAST(floor(${lat} / ${deg}) AS INTEGER)`, x: `CAST(floor(${lon} / ${deg / Math.SQRT1_2}) AS INTEGER)` }
}

/** Every distinct street name of the address rows and of the ranges, for keying in Bun. */
export function gapNamesSql(addresses: string, ranges: string): string {
  return `SELECT DISTINCT street FROM (
  SELECT street FROM ${addresses} WHERE number IS NOT NULL
  UNION ALL SELECT street FROM read_parquet(${quoteSql(ranges)})
) WHERE street IS NOT NULL AND trim(street) <> ''`
}

/** The statements that write the edges no address point's street covers. */
export function streetGapsSql(input: { addresses: string, ranges: string, names: string, areas: string, places: string, out: string, version: string }): string {
  const coarseA = cell(NAME_CELL_KM, 'a.lat', 'a.lon')
  const fineA = cell(NEAR_CELL_KM, 'a.lat', 'a.lon')
  const coarseE = cell(NAME_CELL_KM, 'lat', 'lon')
  const fineE = cell(NEAR_CELL_KM, 'lat', 'lon')
  const town = `coalesce(a.locality, a.postal_city, nullif(left(trim(a.postcode), 5), ''))`
  // An edge looks into its own cell and the eight around it. The edges are streamed past the
  // addresses' cells, so nothing nine times their number is ever held.
  const around = (columns: string, x: string, y: string, from = 'e'): string =>
    `SELECT * EXCLUDE y, unnest([y - 1, y, y + 1]) AS y FROM (SELECT ${columns}, unnest([${x} - 1, ${x}, ${x} + 1]) AS x, ${y} AS y FROM ${from})`
  const nearby = (name: string, x: string, y: string, table: string, key: string, from = 'e'): string =>
    `SELECT q.tlid FROM (${around(`tlid, ${name} AS name`, x, y, from)}) q
    SEMI JOIN ${table} b ON b.${key} = q.name AND b.x = q.x AND b.y = q.y`
  return `INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;
CREATE TEMP TABLE k AS SELECT * FROM read_json(${quoteSql(input.names)}, format = 'newline_delimited', columns = {street: 'VARCHAR', key: 'VARCHAR', near: 'VARCHAR', bare: 'VARCHAR', numbered: 'BOOLEAN', gives: 'VARCHAR[]', asks: 'VARCHAR[]', alike: 'VARCHAR', sort: 'VARCHAR', type: 'VARCHAR', lacking: 'VARCHAR', typeless: 'VARCHAR[]'});
-- Every name of every edge, at the edge's middle.
CREATE TEMP TABLE e AS
  SELECT *, ${coarseE.x} AS cx, ${coarseE.y} AS cy, ${fineE.x} AS fx, ${fineE.y} AS fy
  FROM (
    SELECT r.tlid, r.street, k.key, k.near, k.bare, k.numbered, any_value(k.asks) AS asks, any_value(k.alike) AS alike, any_value(k.sort) AS sort, any_value(k.type) AS type, any_value(r.state) AS state, min(r.zip) AS zip,
      avg(r.start_lat_e6 + r.end_lat_e6) / 2e6 AS lat, avg(r.start_lng_e6 + r.end_lng_e6) / 2e6 AS lon
    FROM read_parquet(${quoteSql(input.ranges)}) r JOIN k ON k.street = r.street
    GROUP BY r.tlid, r.street, k.key, k.near, k.bare, k.numbered
  );
CREATE TEMP TABLE edge_zips AS SELECT DISTINCT r.tlid, k.key, r.zip FROM read_parquet(${quoteSql(input.ranges)}) r JOIN k ON k.street = r.street WHERE r.zip IS NOT NULL;
CREATE TEMP TABLE by_zip AS
  SELECT DISTINCT k.key, left(regexp_replace(coalesce(a.postcode, ''), '[^0-9]', '', 'g'), 5) AS zip
  FROM ${input.addresses} a JOIN k ON k.street = a.street WHERE a.number IS NOT NULL;
CREATE TEMP TABLE by_cell AS SELECT DISTINCT k.key, ${coarseA.x} AS x, ${coarseA.y} AS y FROM ${input.addresses} a JOIN k ON k.street = a.street WHERE a.number IS NOT NULL;
CREATE TEMP TABLE by_near AS SELECT DISTINCT k.near, ${fineA.x} AS x, ${fineA.y} AS y FROM ${input.addresses} a JOIN k ON k.street = a.street WHERE a.number IS NOT NULL;
CREATE TEMP TABLE by_alike AS SELECT DISTINCT k.alike, k.sort, k.type, ${fineA.x} AS x, ${fineA.y} AS y FROM ${input.addresses} a JOIN k ON k.street = a.street WHERE a.number IS NOT NULL AND k.alike IS NOT NULL;
CREATE TEMP TABLE by_looser AS SELECT DISTINCT unnest(k.gives) AS name, ${coarseA.x} AS x, ${coarseA.y} AS y FROM ${input.addresses} a JOIN k ON k.street = a.street WHERE a.number IS NOT NULL;
-- The cells of a town's streets that may lack a type the Census has for that name.
CREATE TEMP TABLE lone AS
  SELECT DISTINCT k.lacking AS name, coalesce(a.region, '') AS state, ${town} AS town, ${coarseA.x} AS x, ${coarseA.y} AS y
  FROM ${input.addresses} a JOIN k ON k.street = a.street SEMI JOIN (SELECT DISTINCT unnest(typeless) AS name FROM e JOIN k USING (street)) t ON t.name = k.lacking
  WHERE a.number IS NOT NULL AND ${town} IS NOT NULL;
-- What the Census calls a street of that name; without a key where it has the name as it is.
CREATE TEMP TABLE census AS
  SELECT DISTINCT name, type_key, street, x, y FROM (
    SELECT k.lacking AS name, NULL::VARCHAR AS type_key, NULL::VARCHAR AS street, e.cx AS x, e.cy AS y FROM e JOIN k ON k.street = e.street WHERE k.lacking IS NOT NULL
    UNION ALL SELECT unnest(k.typeless) AS name, k.key AS type_key, e.street, e.cx AS x, e.cy AS y FROM e JOIN k ON k.street = e.street
  ) c SEMI JOIN lone l ON l.name = c.name;
CREATE TEMP TABLE met AS
  SELECT l.name, l.state, l.town, l.x, l.y, c.type_key, c.street
  FROM (SELECT name, state, town, x, y, nx, unnest([y - 1, y, y + 1]) AS ny FROM (SELECT *, unnest([x - 1, x, x + 1]) AS nx FROM lone)) l
  JOIN census c ON c.name = l.name AND c.x = l.nx AND c.y = l.ny;
-- The types the registers give the name in the town themselves.
CREATE TEMP TABLE written AS
  SELECT name, state, town, min(key) AS lowest, max(key) AS highest FROM (
    SELECT unnest(k.typeless) AS name, k.key, coalesce(a.region, '') AS state, ${town} AS town
    FROM ${input.addresses} a JOIN k ON k.street = a.street WHERE a.number IS NOT NULL
  ) GROUP BY name, state, town;
-- One type, near at least half of the street, and no other.
CREATE TEMP TABLE typed AS
  SELECT o.name, o.state, o.town, o.type_key, o.street FROM (
    SELECT name, state, town, min(type_key) AS type_key, max(type_key) AS other, min(street) AS street, bool_or(type_key IS NULL) AS plain, count(DISTINCT (x, y)) AS near
    FROM met GROUP BY name, state, town
  ) o JOIN (SELECT name, state, town, count(*) AS cells FROM lone GROUP BY name, state, town) s ON s.name = o.name AND s.state = o.state AND s.town = o.town
  LEFT JOIN written w ON w.name = o.name AND w.state = o.state AND w.town = o.town
  WHERE NOT o.plain AND o.type_key = o.other AND o.near * 2 >= s.cells AND (w.lowest IS NULL OR (w.lowest = o.type_key AND w.highest = o.type_key));
CREATE TEMP TABLE by_type AS SELECT DISTINCT t.type_key, l.x, l.y FROM typed t JOIN lone l ON l.name = t.name AND l.state = t.state AND l.town = t.town;
-- At the outermost houses of the register's street, so that it stands within.
CREATE TEMP TABLE types AS
  SELECT ${quoteSql(TYPE_ROW)} || row_number() OVER (ORDER BY state, place, postal_city, zip, street, spot.lat, spot.lon) AS tlid, street, state, place, postal_city, zip, spot.lat AS lat, spot.lon AS lon
  FROM (
    SELECT street, state, place, postal_city, zip, unnest(list_distinct([south, north, {'lat': west.lat, 'lon': west.lon}, {'lat': east.lat, 'lon': east.lon}])) AS spot
    FROM (
      SELECT t.street, a.region AS state, a.locality AS place, a.postal_city, a.postcode AS zip,
        min({'lat': a.lat, 'lon': a.lon}) AS south, max({'lat': a.lat, 'lon': a.lon}) AS north, min({'lon': a.lon, 'lat': a.lat}) AS west, max({'lon': a.lon, 'lat': a.lat}) AS east
      FROM ${input.addresses} a JOIN k ON k.street = a.street JOIN typed t ON t.name = k.lacking AND t.state = coalesce(a.region, '') AND t.town = ${town}
      WHERE a.number IS NOT NULL
      GROUP BY t.street, a.region, a.locality, a.postal_city, a.postcode
    )
  );
-- Each rule is a join on equalities: with any other condition DuckDB compares every edge with every street.
CREATE TEMP TABLE covered AS
  SELECT DISTINCT tlid FROM (
    SELECT z.tlid FROM edge_zips z SEMI JOIN by_zip b ON b.key = z.key AND b.zip = z.zip
    UNION ALL ${nearby('key', 'cx', 'cy', 'by_cell', 'key')}
    UNION ALL ${nearby('near', 'fx', 'fy', 'by_near', 'near')}
    UNION ALL ${nearby('bare', 'fx', 'fy', 'by_near', 'near')}
    UNION ALL ${nearby('ask', 'cx', 'cy', 'by_looser', 'name', '(SELECT tlid, cx, cy, unnest(asks) AS ask FROM e)')}
    UNION ALL ${nearby('sort', 'fx', 'fy', 'by_alike', 'sort')}
    UNION ALL ${nearby('key', 'cx', 'cy', 'by_type', 'type_key')}
  );
-- One letter apart: of the few streets with a house beside the edge, so that no name is compared with every other.
INSERT INTO covered
  SELECT DISTINCT q.tlid FROM (${around('tlid, alike, type', 'fx', 'fy', "(SELECT * FROM e WHERE length(alike) > 5 AND tlid NOT IN (SELECT tlid FROM covered))")}) q
  JOIN by_alike b ON b.x = q.x AND b.y = q.y AND b.type = q.type
  WHERE length(b.alike) > 5 AND abs(length(b.alike) - length(q.alike)) < 2 AND damerau_levenshtein(b.alike, q.alike) = 1;
CREATE TEMP TABLE gap AS
  SELECT tlid, any_value(state) AS state, min(zip) AS zip, ${meanSql('lat')} AS lat, ${meanSql('lon')} AS lon,
    list(street ORDER BY numbered, length(street) DESC, street) AS names
  FROM e WHERE tlid NOT IN (SELECT tlid FROM covered) GROUP BY tlid;
CREATE TEMP TABLE pl AS
  SELECT n.municipality, ST_GeomFromWKB(r.wkb) AS geom
  FROM read_parquet(${quoteSql(input.areas)}) r
  JOIN read_json(${quoteSql(input.places)}, format = 'newline_delimited', columns = {geoid: 'VARCHAR', municipality: 'VARCHAR'}) n USING (geoid);
CREATE TEMP TABLE placed AS
  SELECT gap.tlid, min(pl.municipality) AS place FROM gap JOIN pl ON ST_Contains(pl.geom, ST_Point(gap.lon, gap.lat)) GROUP BY gap.tlid;
COPY (
  SELECT * FROM (
    SELECT gap.tlid, names[1] AS street, names[2] AS street_alt, gap.state, placed.place, NULL::VARCHAR AS postal_city, gap.zip, gap.lat, gap.lon
    FROM gap LEFT JOIN placed USING (tlid)
    UNION ALL SELECT tlid, street, NULL AS street_alt, state, place, postal_city, zip, lat, lon FROM types
  ) ORDER BY tlid
) TO ${quoteSql(input.out)} (FORMAT parquet, COMPRESSION zstd, KV_METADATA {${VERSION_KEY}: ${quoteSql(input.version)}});
COPY (SELECT (SELECT count(DISTINCT tlid) FROM e) AS edges, (SELECT count(*) FROM covered) AS covered, (SELECT count(*) FROM gap) AS gaps, (SELECT count(*) FROM placed) AS placed, (SELECT count(*) FROM typed) AS typed) TO ${quoteSql(`${input.out}.counts.json`)} (FORMAT json);`
}

export interface StreetGapsReport {
  streetGapsVersion: number
  vintage: string
  /** What the step was made from: the staged address files and the staged ranges. */
  inputs: Record<string, string>
  /** Named, numbered Census edges; those an address street covers; those left. */
  edges: number
  covered: number
  gaps: number
  /** Gap edges that lie in a municipality or census-designated place. */
  placed: number
  /** Streets of a town whose register leaves their type out, which the Census has. */
  typed: number
  seconds: number
}

export interface FindStreetGapsOptions {
  buildDir: string
  vintage: string
  /** The PLACE files that name each edge's city. */
  places: readonly PlaceFile[]
}

/** The staged address files of the US, but this step's own. */
function addressFiles(buildDir: string): string[] {
  const dir = stageDir(buildDir, 'US')
  if (!existsSync(dir))
    return []
  return [...new Bun.Glob('*.parquet').scanSync({ cwd: dir })].filter(file => file !== `${TIGER_STREETS_MAPPING.name}.parquet`).sort().map(file => join(dir, file))
}

async function gapInputs(buildDir: string): Promise<Record<string, string>> {
  const files = [...addressFiles(buildDir), stagedRangesFile(buildDir)]
  return Object.fromEntries(await Promise.all(files.map(async file => [file.slice(buildDir.length + 1), await sha256File(file)] as const)))
}

/** The gaps already found from these very inputs, or null. */
export async function currentStreetGaps(buildDir: string, vintage: string): Promise<StreetGapsReport | null> {
  const file = streetGapsReportFile(buildDir)
  if (!existsSync(file) || !existsSync(streetGapsFile(buildDir)) || !existsSync(stagedRangesFile(buildDir)))
    return null
  const report = await Bun.file(file).json() as StreetGapsReport
  return report.streetGapsVersion === STREET_GAPS_VERSION && report.vintage === vintage
    && JSON.stringify(report.inputs) === JSON.stringify(await gapInputs(buildDir))
    ? report
    : null
}

/** Writes `street-gaps.parquet` from the staged ranges and the staged address rows. */
export async function findStreetGaps(options: FindStreetGapsOptions): Promise<StreetGapsReport> {
  const started = performance.now()
  const { buildDir } = options
  const ranges = stagedRangesFile(buildDir)
  if (!existsSync(ranges))
    throw new Error(`No staged TIGER ranges at ${ranges}: stage them first (#28)`)
  const files = addressFiles(buildDir)
  if (!files.length)
    throw new Error(`No staged US addresses in ${stageDir(buildDir, 'US')}: stage them first (#21)`)
  if (!options.places.length)
    throw new Error('No Census place files: the gaps would have no city')
  const dir = tigerDir(buildDir)
  mkdirSync(dir, { recursive: true })
  const read = `read_parquet([${files.map(quoteSql).join(', ')}])`
  const slugs = (await Array.fromAsync(duckdbRows<{ slug: string }>(`SELECT DISTINCT source_slug AS slug FROM ${read}`))).map(row => row.slug)
  const copies = supersededSources(slugs)
  const addresses = copies.length ? `(SELECT * FROM ${read} WHERE source_slug NOT IN (${copies.map(quoteSql).join(', ')}))` : read

  const out = streetGapsFile(buildDir)
  const tmp = `${out}.tmp`
  const names = join(dir, 'gap-names.tmp.ndjson')
  const areas = join(dir, 'gap-areas.tmp.parquet')
  const places = join(dir, 'gap-places.tmp.ndjson')
  try {
    // The fold is Bun's, never a SQL imitation of it.
    const keysOf = usStreetKeys()
    const nameWriter = freshWriter(names)
    for await (const { street } of duckdbRows<{ street: string }>(gapNamesSql(addresses, ranges)))
      nameWriter.write(`${JSON.stringify({ street, ...keysOf(street) })}\n`)
    await nameWriter.end()

    await duckdbExec(placeAreasSql(options.places, areas))
    const placeWriter = freshWriter(places)
    for await (const row of duckdbRows<{ geoid: string, name: string, lsad: string | null, classfp: string | null }>(`SELECT geoid, name, lsad, classfp FROM read_parquet(${quoteSql(areas)})`)) {
      const municipality = municipalName(row)
      if (municipality)
        placeWriter.write(`${JSON.stringify({ geoid: row.geoid, municipality })}\n`)
    }
    await placeWriter.end()

    await duckdbExec(streetGapsSql({ addresses, ranges, names, areas, places, out: tmp, version: options.vintage }))
    const counts = await Bun.file(`${tmp}.counts.json`).json() as Record<'edges' | 'covered' | 'gaps' | 'placed' | 'typed', number>
    renameSync(tmp, out)
    const report: StreetGapsReport = {
      streetGapsVersion: STREET_GAPS_VERSION,
      vintage: options.vintage,
      inputs: await gapInputs(buildDir),
      edges: Number(counts.edges),
      covered: Number(counts.covered),
      gaps: Number(counts.gaps),
      placed: Number(counts.placed),
      typed: Number(counts.typed),
      seconds: Math.round((performance.now() - started) / 1000),
    }
    await Bun.write(streetGapsReportFile(buildDir), `${JSON.stringify(report, null, 2)}\n`)
    return report
  }
  finally {
    for (const file of [names, areas, places, tmp, `${tmp}.counts.json`]) rmSync(file, { force: true })
  }
}

/** Stages the gaps as street-only rows, replacing an earlier run's when the gaps changed. */
export async function stageStreetGaps(options: { buildDir: string, vintage: string, changed: boolean, blockedSlugs: readonly string[], knownSlugs?: ReadonlySet<string> }): Promise<StageReport> {
  const { buildDir, vintage } = options
  if (options.changed) {
    rmSync(stagedFile(buildDir, 'US', TIGER_STREETS_MAPPING.name), { force: true })
    rmSync(stageReportFile(buildDir, 'US', TIGER_STREETS_MAPPING.name), { force: true })
  }
  const { report } = await stageCountry({
    buildDir,
    mapping: TIGER_STREETS_MAPPING,
    country: 'US',
    version: vintage,
    input: streetGapsFile(buildDir),
    blockedSlugs: options.blockedSlugs,
    ...(options.knownSlugs ? { knownSlugs: options.knownSlugs } : {}),
  })
  return report
}
