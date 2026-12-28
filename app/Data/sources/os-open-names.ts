/**
 * OS Open Names (#26): Great Britain's named roads, the street source of the
 * United Kingdom, which has no open address register (licence review S36,
 * Open Government Licence v3.0).
 *
 * OS publishes the product through its downloads API: one CSV archive of
 * about 820 files, one per 10 km grid square, with no header row (the header
 * is `Doc/OS_Open_Names_Header.csv`), coordinates in British National Grid,
 * and every kind of name in one table. `prepareOsOpenNames` turns a release
 * into the two Parquet files staging reads, the named roads and the unit
 * postcodes:
 *
 * 1. The product listing names the current release and its archive's MD5 and
 *    size. OS serves only its latest release, so a pinned version that is no
 *    longer current fails here, naming the newer one.
 * 2. The archive is downloaded beside its final name and checked against both.
 * 3. The `Named Road` and `Postcode` rows of every data file are streamed
 *    out of the archive (each entry's CRC-32 is checked as it inflates) into
 *    two gzipped CSVs with the header in front. OS derives its postcodes from
 *    Code-Point Open and names each one's populated place, district and
 *    region, which Code-Point Open itself does not. Other kinds (places,
 *    numbered roads) are left behind: places come from GeoNames.
 * 4. DuckDB converts each to Parquet, the point moved from EPSG:27700 to
 *    WGS 84, with the release recorded in the file's metadata.
 *
 * The archive and the CSVs are removed once both Parquet files are written;
 * a rerun with them in place does nothing.
 */

import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { streamLines } from '../Ip/readers'
import { duckdbExec } from '../duckdb'
import { quoteSql } from '../Staging'
import { zipEntries, zipEntryStream } from '../ZipEntry'
import { SourceMappingError } from './index'

export const OS_DOWNLOADS_API = 'https://api.os.uk/downloads/v1/products'
export const OS_OPEN_NAMES_PRODUCT = 'OpenNames'

/** The columns of every OS Open Names CSV file, in order (`Doc/OS_Open_Names_Header.csv`). */
export const OS_OPEN_NAMES_COLUMNS = [
  'ID', 'NAMES_URI', 'NAME1', 'NAME1_LANG', 'NAME2', 'NAME2_LANG', 'TYPE', 'LOCAL_TYPE',
  'GEOMETRY_X', 'GEOMETRY_Y', 'MOST_DETAIL_VIEW_RES', 'LEAST_DETAIL_VIEW_RES',
  'MBR_XMIN', 'MBR_YMIN', 'MBR_XMAX', 'MBR_YMAX',
  'POSTCODE_DISTRICT', 'POSTCODE_DISTRICT_URI', 'POPULATED_PLACE', 'POPULATED_PLACE_URI', 'POPULATED_PLACE_TYPE',
  'DISTRICT_BOROUGH', 'DISTRICT_BOROUGH_URI', 'DISTRICT_BOROUGH_TYPE',
  'COUNTY_UNITARY', 'COUNTY_UNITARY_URI', 'COUNTY_UNITARY_TYPE',
  'REGION', 'REGION_URI', 'COUNTRY', 'COUNTRY_URI',
  'RELATED_SPATIAL_OBJECT', 'SAME_AS_DBPEDIA', 'SAME_AS_GEONAMES',
] as const

/** The prepared files' names, and the Parquet metadata key that records the release. */
/** The slug of the source whose rows have an extent (#409); their `source_id` is the file's `id`. */
export const EXTENTS_SOURCE = 'os-open-names-gb'

/** How far a country's roads reach: Parquet with `id`, `south`, `west`, `north`, `east` in degrees. */
export interface RoadExtents {
  file: string
  sha256: string
}

/** Named for its columns: a file prepared before the extents (#409) is not taken for this one. */
export const OS_OPEN_NAMES_FILE = 'named-roads-extents.parquet'
export const OS_OPEN_NAMES_POSTCODES_FILE = 'postcodes.parquet'
export const OS_OPEN_NAMES_VERSION_KEY = 'os_open_names_version'

const HEADER_ENTRY = 'Doc/OS_Open_Names_Header.csv'
const DATA_ENTRY = /^Data\/[^/]+\.csv$/
/** `TYPE` then `LOCAL_TYPE` of a named road and of a unit postcode; both are unquoted codes. */
const NAMED_ROAD = ',transportNetwork,Named Road,'
const POSTCODE = ',other,Postcode,'

type OsLine = { kind: 'header' | 'road' | 'postcode', line: string }

export interface OsDownload {
  url: string
  md5: string
  size: number
  fileName: string
  format: string
  area: string
}

/** The current release of an OS downloads product and its files. */
export async function osProduct(product: string, get: typeof fetch = fetch): Promise<{ version: string, downloads: OsDownload[] }> {
  const info = await get(`${OS_DOWNLOADS_API}/${product}`)
  if (!info.ok)
    throw new Error(`OS ${product}: the product listing answered ${info.status}`)
  const { version } = await info.json() as { version?: string }
  const files = await get(`${OS_DOWNLOADS_API}/${product}/downloads`)
  if (!files.ok)
    throw new Error(`OS ${product}: the download listing answered ${files.status}`)
  if (!version)
    throw new Error(`OS ${product}: the product listing names no version`)
  return { version, downloads: await files.json() as OsDownload[] }
}

/** The MD5 of a file, read as a stream. */
async function md5File(file: string): Promise<string> {
  const hasher = new Bun.CryptoHasher('md5')
  for await (const chunk of Bun.file(file).stream()) hasher.update(chunk)
  return hasher.digest('hex')
}

/** The archive's header line, then its named roads and unit postcodes, files in name order. */
async function* osLines(zip: string): AsyncGenerator<OsLine> {
  const entries = zipEntries(zip)
  const header = entries.find(e => e.name === HEADER_ENTRY)
  if (!header)
    throw new SourceMappingError(`OS Open Names archive has no ${HEADER_ENTRY}`)
  let headerLine = ''
  for await (const line of streamLines(zipEntryStream(zip, header))) {
    headerLine = line.replace(/^﻿/, '').trim()
    break
  }
  if (headerLine !== OS_OPEN_NAMES_COLUMNS.join(','))
    throw new SourceMappingError(`OS Open Names columns changed: ${headerLine.slice(0, 300)}; review the os-open-names mapping`)
  yield { kind: 'header', line: headerLine }
  const data = entries.filter(e => DATA_ENTRY.test(e.name)).sort((a, b) => a.name.localeCompare(b.name))
  if (!data.length)
    throw new SourceMappingError('OS Open Names archive has no Data/*.csv files')
  for (const entry of data) {
    for await (const line of streamLines(zipEntryStream(zip, entry))) {
      if (line.includes(NAMED_ROAD))
        yield { kind: 'road', line }
      else if (line.includes(POSTCODE))
        yield { kind: 'postcode', line }
    }
  }
}

/**
 * Writes the header line into both files, then each line into its kind's
 * file, gzipped. Each write waits for its stream, so memory holds a few
 * lines, never a file.
 */
async function splitToGzip(lines: AsyncGenerator<OsLine>, files: Record<'road' | 'postcode', string>): Promise<void> {
  const encoder = new TextEncoder()
  const kinds = ['road', 'postcode'] as const
  const streams = Object.fromEntries(kinds.map((kind) => {
    const gzip = new CompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>
    return [kind, { writer: gzip.writable.getWriter(), done: Bun.write(files[kind], new Response(gzip.readable)) }]
  })) as Record<'road' | 'postcode', { writer: WritableStreamDefaultWriter<Uint8Array>, done: Promise<number> }>
  try {
    for await (const { kind, line } of lines) {
      const bytes = encoder.encode(`${line}\n`)
      for (const target of kind === 'header' ? kinds : [kind]) {
        const { writer } = streams[target]
        await writer.ready
        await writer.write(bytes)
      }
    }
    for (const kind of kinds) await streams[kind].writer.close()
    await Promise.all(kinds.map(kind => streams[kind].done))
  }
  catch (error) {
    for (const kind of kinds) await streams[kind].writer.abort(error).catch(() => {})
    await Promise.allSettled(kinds.map(kind => streams[kind].done))
    throw error
  }
}

/**
 * The DuckDB statement that turns a CSV of named roads or of unit postcodes
 * into a staged input. Both have the same columns: a postcode's NAME1 is the
 * code as written (`SW1A 2AA`), and it has no NAME2 or postcode district.
 * A road's extent is `south`, `west`, `north` and `east` (#409).
 */
export function osParquetSql(csv: string, out: string, version: string): string {
  const columns = `{${OS_OPEN_NAMES_COLUMNS.map(c => `'${c}': 'VARCHAR'`).join(', ')}}`
  return `INSTALL spatial; LOAD spatial;
COPY (
  SELECT
    ID AS id, NAME1 AS name1, NAME1_LANG AS name1_lang, NAME2 AS name2, NAME2_LANG AS name2_lang,
    POSTCODE_DISTRICT AS postcode_district, POPULATED_PLACE AS populated_place,
    DISTRICT_BOROUGH AS district_borough, COUNTY_UNITARY AS county_unitary,
    REGION AS region, COUNTRY AS country_name,
    ST_Y(p) AS lat, ST_X(p) AS lon,
    ST_YMin(e) AS south, ST_XMin(e) AS west, ST_YMax(e) AS north, ST_XMax(e) AS east
  FROM (
    SELECT *, ST_Transform(ST_Point(CAST(GEOMETRY_X AS DOUBLE), CAST(GEOMETRY_Y AS DOUBLE)), 'EPSG:27700', 'EPSG:4326', true) AS p,
      ST_Transform(ST_MakeEnvelope(TRY_CAST(MBR_XMIN AS DOUBLE), TRY_CAST(MBR_YMIN AS DOUBLE), TRY_CAST(MBR_XMAX AS DOUBLE), TRY_CAST(MBR_YMAX AS DOUBLE)), 'EPSG:27700', 'EPSG:4326', true) AS e
    FROM read_csv(${quoteSql(csv)}, header = true, columns = ${columns}, quote = '"', escape = '"')
  )
  ORDER BY id
) TO ${quoteSql(out)} (FORMAT parquet, COMPRESSION zstd, KV_METADATA {${OS_OPEN_NAMES_VERSION_KEY}: ${quoteSql(version)}});`
}

export interface PrepareOsOpenNamesOptions {
  /** The pinned release, `YYYY-MM`. */
  version: string
  /** Where the archive and the prepared file live, one directory per release. */
  dir: string
  fetch?: typeof fetch
  onProgress?: (message: string) => void | Promise<void>
}

/**
 * The named roads and unit postcodes of one OS Open Names release as Parquet
 * (see the module comment); returns the named roads' path, with
 * `OS_OPEN_NAMES_POSTCODES_FILE` beside it.
 */
export async function prepareOsOpenNames(options: PrepareOsOpenNamesOptions): Promise<string> {
  const out = join(options.dir, OS_OPEN_NAMES_FILE)
  const postcodesOut = join(options.dir, OS_OPEN_NAMES_POSTCODES_FILE)
  if (existsSync(out) && existsSync(postcodesOut))
    return out
  const get = options.fetch ?? fetch
  const progress = async (m: string): Promise<void> => { await options.onProgress?.(m) }

  const product = await osProduct(OS_OPEN_NAMES_PRODUCT, get)
  if (product.version !== options.version)
    throw new SourceMappingError(`OS Open Names ${options.version} is no longer served; OS now serves ${product.version}. Set MAPS_OS_OPEN_NAMES_VERSION=${product.version} to build from it`)
  const download = product.downloads.find(d => d.format === 'CSV' && d.area === 'GB')
  if (!download)
    throw new SourceMappingError(`OS Open Names ${product.version} has no GB CSV download`)

  mkdirSync(options.dir, { recursive: true })
  const zip = join(options.dir, download.fileName)
  if (!existsSync(zip) || statSync(zip).size !== download.size) {
    await progress(`downloading ${download.fileName} (${Math.round(download.size / 1e6)} MB)`)
    const response = await get(download.url)
    if (!response.ok)
      throw new Error(`OS Open Names: ${download.url} answered ${response.status}`)
    const partial = `${zip}.part`
    rmSync(partial, { force: true })
    await Bun.write(partial, response)
    renameSync(partial, zip)
  }
  const size = statSync(zip).size
  const md5 = await md5File(zip)
  if (size !== download.size || md5 !== download.md5) {
    rmSync(zip, { force: true })
    throw new Error(`OS Open Names: ${download.fileName} is ${size} bytes with MD5 ${md5}; OS lists ${download.size} bytes and ${download.md5}`)
  }

  await progress('extracting named roads and postcodes')
  const roadsCsv = join(options.dir, 'named-roads.csv.gz')
  const postcodesCsv = join(options.dir, 'postcodes.csv.gz')
  await splitToGzip(osLines(zip), { road: roadsCsv, postcode: postcodesCsv })

  await progress('writing Parquet')
  for (const [csv, file] of [[roadsCsv, out], [postcodesCsv, postcodesOut]] as const) {
    const tmp = `${file}.tmp`
    rmSync(tmp, { force: true })
    await duckdbExec(osParquetSql(csv, tmp, product.version))
    renameSync(tmp, file)
    rmSync(csv, { force: true })
  }
  rmSync(zip, { force: true })
  return out
}
