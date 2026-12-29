/**
 * Postcodes a register publishes apart from its addresses (#348).
 *
 * Estonia's address system (ADS) gives a postcode to every address, but the
 * copy the build reads leaves it out. The Land and Spatial Development Board
 * publishes them each month in a file of their own: postcode, address and
 * position (licence row S81). An address without a postcode takes
 *
 * 1. that of the entry it stands on, within `SAME_POINT_M`,
 * 2. or that of the entry with its name in its village or town,
 * 3. or the one the three nearest entries share, the first within `NEAR_M`.
 *
 * Every other address stays without. The codes are of single streets and
 * houses, so nothing is taken from a village as a whole. Of the 2.28 million
 * addresses of Overture 2026-12-16.0, 61% stand on an entry, 37% have the name
 * of one and 1% three neighbours who agree: 99.3% get a postcode. Point and
 * name give the same one for 99.99% of the addresses that have both, and
 * neighbours who agree are right for 99.1%.
 *
 * As in app/Data/MissingPostcodes.ts, this runs on the conflated rows, and a
 * postcode the rows already have is never changed.
 */

import type { FilledPostcodes } from './MissingPostcodes'
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from './duckdb'
import { quoteSql } from './Staging'
import { findZipEntry, zipEntryStream } from './ZipEntry'

interface PostcodeRegister {
  /** `DataSource` slug whose licence covers the file. */
  slug: string
  url: string
  /** The file inside the archive. */
  entry: string
  /** The fewest addresses it may hold: a cut-off download must not pass. */
  minRows: number
  /** Selects `(code, name, places, x, y)` from its CSV: the address in its village, and the places it lies in. */
  columns: string
  delimiter: string
  /** The projection of `x` and `y`. */
  crs: string
  /** What the file shortens, and the register's own copy writes out. */
  shortened: Readonly<Record<string, string>>
}

export const POSTCODE_REGISTERS: Readonly<Record<string, PostcodeRegister>> = {
  EE: {
    slug: 'ads-ee-postcodes',
    url: 'https://geoportaal.maaruum.ee/docs/aadress/sihtnumbrid.zip',
    entry: 'sihtnumbrid.csv',
    minRows: 1_000_000,
    // `Harju maakond, Keila linn, Pargi tn 2b`: county, town, and the address once more.
    columns: `SIHTNUMBER AS code, LAHIAADRESS AS name, str_split(TAISAADRESS, ', ')[1:-2] AS places, TRY_CAST(VIITEPUNKT_X AS DOUBLE) AS x, TRY_CAST(VIITEPUNKT_Y AS DOUBLE) AS y`,
    delimiter: ';',
    crs: 'EPSG:3301',
    shortened: { 'tänav': 'tn', 'maantee': 'mnt', 'puiestee': 'pst' },
  },
}
const CODE = '^[1-9]\\d{4}$'

/** An address stands on an entry of the file this near to it: both are the same register's points. */
const SAME_POINT_M = 2
/** An entry with the address's name is that address no farther off than this. */
const SAME_NAME_M = 3000
/** The nearest of the three neighbours who have to agree lies no farther off than this. */
export const NEAR_M = 25
const ASKED = 3

/** Join cells: at least `SAME_POINT_M`, and as large as three neighbours usually need. */
const POINT_CELL = [0.0005, 0.001] as const
const NEAR_CELL = [0.002, 0.004] as const

export interface RegisterPostcodeFile {
  /** `(code, name, places, lat, lon)`. */
  register: string
  country: string
  /** The day the file was made. */
  version: string
}

const metres = (a: string, b: string): string =>
  `(111195 * sqrt(pow(${a}.lat - ${b}.lat, 2) + pow((${a}.lon - ${b}.lon) * cos(radians(${b}.lat)), 2)))`
const cell = (value: string, size: number): string => `CAST(floor(${value} / ${size}) AS INTEGER)`

/** `Pärnu maantee 10` and `Pärnu mnt 10` are one name. */
function nameKey(name: string, country: string): string {
  const short = Object.entries(POSTCODE_REGISTERS[country]!.shortened)
  return short.reduce((sql, [long, kept]) => `regexp_replace(${sql}, ${quoteSql(`(^| )${long}( |$)`)}, ${quoteSql(`\\1${kept}\\2`)}, 'g')`, `lower(regexp_replace(trim(${name}), '\\s+', ' ', 'g'))`)
}

export interface RegisterPostcodeOptions {
  country: string
  cacheDir: string
  /** Slugs of the sources a build may use. */
  approved: ReadonlySet<string>
  fetch?: typeof fetch
  minRows?: number
}

/** Downloads the country's postcode file, once; undefined for a country without one, or whose source is not approved. */
export async function registerPostcodeFile(options: RegisterPostcodeOptions): Promise<RegisterPostcodeFile | undefined> {
  const country = options.country.toUpperCase()
  const known = POSTCODE_REGISTERS[country]
  if (!known || !options.approved.has(known.slug))
    return undefined
  mkdirSync(options.cacheDir, { recursive: true })
  const prefix = `register-postcodes-${country}-`
  const made = readdirSync(options.cacheDir).filter(name => name.startsWith(prefix) && name.endsWith('.parquet')).sort().at(-1)
  if (made)
    return { register: join(options.cacheDir, made), country, version: made.slice(prefix.length, -'.parquet'.length) }

  const response = await (options.fetch ?? fetch)(known.url)
  if (!response.ok)
    throw new Error(`Postcode register of ${country}: download answered ${response.status}`)
  const own = join(options.cacheDir, `postcodes-register-${country}.${process.pid}`)
  const [zip, text, partial] = [`${own}.zip`, `${own}.csv`, `${own}.partial`]
  try {
    await Bun.write(zip, response)
    const entry = findZipEntry(zip, known.entry)
    if (!entry)
      throw new Error(`Postcode register of ${country}: the archive holds no ${known.entry}`)
    await Bun.write(text, new Response(zipEntryStream(zip, entry)))
    await duckdbExec(`INSTALL spatial; LOAD spatial; COPY (
  SELECT code, name, places, ST_Y(p) AS lat, ST_X(p) AS lon FROM (
    SELECT trim(code) AS code, ${nameKey('name', country)} AS name, list_transform(places, lambda place: lower(trim(place))) AS places, ST_Transform(ST_Point(x, y), ${quoteSql(known.crs)}, 'EPSG:4326', true) AS p
    FROM (SELECT ${known.columns} FROM read_csv(${quoteSql(text)}, delim = ${quoteSql(known.delimiter)}, header = true, all_varchar = true))
    WHERE regexp_matches(trim(code), ${quoteSql(CODE)}) AND x IS NOT NULL AND y IS NOT NULL
  ) ORDER BY lat, lon, code, name
) TO ${quoteSql(partial)} (FORMAT parquet, COMPRESSION zstd)`)
    const [row] = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*)::INTEGER AS n FROM read_parquet(${quoteSql(partial)})`))
    const least = options.minRows ?? known.minRows
    if (row!.n < least)
      throw new Error(`Postcode register of ${country}: ${row!.n} addresses with a postcode, fewer than the ${least} expected`)
    const register = join(options.cacheDir, `${prefix}${entry.modified}.parquet`)
    renameSync(partial, register)
    return { register, country, version: entry.modified }
  }
  finally {
    for (const f of [zip, text, partial]) rmSync(f, { force: true })
  }
}

/** The statements that write `(source_slug, source_id, code)` for each of `rows` with a postcode in the file, and the counts. */
export function registerPostcodesSql(input: { rows: string, file: RegisterPostcodeFile, out: string, counts: string }): string {
  const { rows, file } = input
  const key = (name: string): string => nameKey(name, file.country)
  const around = (table: string, [lat, lon]: readonly [number, number]): string =>
    `(SELECT *, ${cell('lat', lat)} + dy.v AS y, ${cell('lon', lon)} + dx.v AS x FROM ${table}, (VALUES (-1), (0), (1)) dy(v), (VALUES (-1), (0), (1)) dx(v))`
  const points = ([lat, lon]: readonly [number, number]): string => `(SELECT *, ${cell('lat', lat)} AS y, ${cell('lon', lon)} AS x FROM points)`
  return `CREATE TEMP TABLE entries AS SELECT * FROM read_parquet(${quoteSql(file.register)});
CREATE TEMP TABLE points AS SELECT DISTINCT code, round(lat, 6) AS lat, round(lon, 6) AS lon FROM entries;
CREATE TEMP TABLE asked AS
  SELECT source_slug, source_id, lat, lon, lower(trim(locality)) AS town,
    -- A farm is found by its name alone: the register's copy has it as the number.
    list_distinct([${key(`concat_ws(' ', street, number)`)}, CASE WHEN regexp_matches(number, '^\\D') THEN ${key('number')} END]) AS called
  FROM ${rows} WHERE coalesce(trim(postcode), '') = '';
CREATE TEMP TABLE by_point AS
  SELECT s.lat, s.lon, arg_min(p.code, (${metres('p', 's')}, p.code)) AS code
  FROM ${around('(SELECT DISTINCT lat, lon FROM asked)', POINT_CELL)} s JOIN ${points(POINT_CELL)} p USING (y, x)
  WHERE ${metres('p', 's')} <= ${SAME_POINT_M} GROUP BY ALL;
CREATE TEMP TABLE by_name AS
  SELECT a.source_slug, a.source_id, min(e.code) AS code
  FROM (SELECT * EXCLUDE (called), unnest(called) AS name FROM asked) a
  JOIN (SELECT code, name, lat, lon, unnest(places) AS town FROM entries) e ON e.town = a.town AND e.name = a.name
  WHERE ${metres('e', 'a')} <= ${SAME_NAME_M} GROUP BY ALL HAVING count(DISTINCT e.code) = 1;
CREATE TEMP TABLE told AS
  SELECT a.source_slug, a.source_id, a.lat, a.lon, p.code AS point_code, n.code AS name_code
  FROM asked a LEFT JOIN by_point p USING (lat, lon) LEFT JOIN by_name n USING (source_slug, source_id);
CREATE TEMP TABLE by_neighbours AS
  SELECT lat, lon, near[1] AS code FROM (
    SELECT s.lat, s.lon, arg_min(p.code, (${metres('p', 's')}, p.code), ${ASKED}) AS near, min(${metres('p', 's')}) AS nearest
    FROM ${around('(SELECT DISTINCT lat, lon FROM told WHERE point_code IS NULL AND name_code IS NULL)', NEAR_CELL)} s JOIN ${points(NEAR_CELL)} p USING (y, x) GROUP BY s.lat, s.lon
  ) WHERE nearest <= ${NEAR_M} AND len(near) = ${ASKED} AND list_unique(near) = 1;
CREATE TEMP TABLE found AS SELECT t.*, n.code AS near_code FROM told t LEFT JOIN by_neighbours n ON n.lat = t.lat AND n.lon = t.lon AND t.point_code IS NULL AND t.name_code IS NULL;
COPY (SELECT count(*) AS missing, count(point_code) AS by_point, count(*) FILTER (point_code IS NULL AND name_code IS NOT NULL) AS by_name, count(near_code) AS by_neighbours,
  count(*) FILTER (point_code IS NOT NULL AND name_code IS NOT NULL) AS checked, count(*) FILTER (point_code = name_code) AS right_ones FROM found) TO ${quoteSql(input.counts)} (FORMAT json);
COPY (SELECT source_slug, source_id, coalesce(point_code, name_code, near_code) AS code FROM found WHERE coalesce(point_code, name_code, near_code) IS NOT NULL ORDER BY source_slug, source_id) TO ${quoteSql(input.out)} (FORMAT parquet, COMPRESSION zstd);`
}

/** `rows` (a FROM clause) with the codes of `found` where a row has none. */
export function registerFilledRowsSql(rows: string, found: string): string {
  return `(SELECT s.* REPLACE (coalesce(nullif(trim(s.postcode), ''), f.code) AS postcode) FROM ${rows} s LEFT JOIN read_parquet(${quoteSql(found)}) f USING (source_slug, source_id))`
}

/** Finds the postcodes for `rows` and writes them to `found`. `checked` counts addresses both the point and the name give a code. */
export async function findRegisterPostcodes(rows: string, file: RegisterPostcodeFile, found: string): Promise<FilledPostcodes> {
  const countsFile = `${found}.json`
  try {
    await duckdbExec(registerPostcodesSql({ rows, file, out: found, counts: countsFile }))
    const c = await Bun.file(countsFile).json() as Record<'missing' | 'by_point' | 'by_name' | 'by_neighbours' | 'checked' | 'right_ones', number>
    const [byPoint, byName, byNeighbours] = [Number(c.by_point), Number(c.by_name), Number(c.by_neighbours)]
    return { missing: Number(c.missing), filled: byPoint + byName + byNeighbours, byPoint, byName, byNeighbours, checked: Number(c.checked), right: Number(c.right_ones) }
  }
  finally {
    rmSync(countsFile, { force: true })
  }
}
