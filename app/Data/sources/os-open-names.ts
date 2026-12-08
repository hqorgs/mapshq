/**
 * OS Open Names (#26): Great Britain's named roads, the street source of the
 * United Kingdom, which has no open address register (licence review S36,
 * Open Government Licence v3.0).
 *
 * OS publishes the product through its downloads API: one CSV archive of
 * about 820 files, one per 10 km grid square, with no header row (the header
 * is `Doc/OS_Open_Names_Header.csv`), coordinates in British National Grid,
 * and every kind of name in one table. `prepareOsOpenNames` turns a release
 * into the one Parquet file staging reads:
 *
 * 1. The product listing names the current release and its archive's MD5 and
 *    size. OS serves only its latest release, so a pinned version that is no
 *    longer current fails here, naming the newer one.
 * 2. The archive is downloaded beside its final name and checked against both.
 * 3. The `Named Road` rows of every data file are streamed out of the archive
 *    (each entry's CRC-32 is checked as it inflates) into a gzipped CSV with
 *    the header in front; other kinds (places, postcodes, numbered roads) are
 *    left behind, as places come from GeoNames and postcodes from Code-Point
 *    Open (#30).
 * 4. DuckDB converts that to Parquet, the point moved from EPSG:27700 to
 *    WGS 84, with the release recorded in the file's metadata.
 *
 * The archive and the CSV are removed once the Parquet is written; a rerun
 * with the Parquet in place does nothing.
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

/** The prepared file's name, and the Parquet metadata key that records the release. */
export const OS_OPEN_NAMES_FILE = 'named-roads.parquet'
export const OS_OPEN_NAMES_VERSION_KEY = 'os_open_names_version'

const HEADER_ENTRY = 'Doc/OS_Open_Names_Header.csv'
const DATA_ENTRY = /^Data\/[^/]+\.csv$/
/** `TYPE` then `LOCAL_TYPE` of a named road; both are unquoted codes. */
const NAMED_ROAD = ',transportNetwork,Named Road,'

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

/** The named-road lines of the archive: the header, then every data file's matching rows, files in name order. */
async function* namedRoadLines(zip: string): AsyncGenerator<string> {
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
  yield headerLine
  const data = entries.filter(e => DATA_ENTRY.test(e.name)).sort((a, b) => a.name.localeCompare(b.name))
  if (!data.length)
    throw new SourceMappingError('OS Open Names archive has no Data/*.csv files')
  for (const entry of data) {
    for await (const line of streamLines(zipEntryStream(zip, entry))) {
      if (line.includes(NAMED_ROAD))
        yield line
    }
  }
}

/** The DuckDB statement that turns the named-road CSV into the staged input. */
export function namedRoadsParquetSql(csv: string, out: string, version: string): string {
  const columns = `{${OS_OPEN_NAMES_COLUMNS.map(c => `'${c}': 'VARCHAR'`).join(', ')}}`
  return `INSTALL spatial; LOAD spatial;
COPY (
  SELECT
    ID AS id, NAME1 AS name1, NAME1_LANG AS name1_lang, NAME2 AS name2, NAME2_LANG AS name2_lang,
    POSTCODE_DISTRICT AS postcode_district, POPULATED_PLACE AS populated_place,
    DISTRICT_BOROUGH AS district_borough, COUNTY_UNITARY AS county_unitary,
    REGION AS region, COUNTRY AS country_name,
    ST_Y(p) AS lat, ST_X(p) AS lon
  FROM (
    SELECT *, ST_Transform(ST_Point(CAST(GEOMETRY_X AS DOUBLE), CAST(GEOMETRY_Y AS DOUBLE)), 'EPSG:27700', 'EPSG:4326', true) AS p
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

/** The named roads of one OS Open Names release as Parquet (see the module comment); returns its path. */
export async function prepareOsOpenNames(options: PrepareOsOpenNamesOptions): Promise<string> {
  const out = join(options.dir, OS_OPEN_NAMES_FILE)
  if (existsSync(out))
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

  await progress('extracting named roads')
  const csv = join(options.dir, 'named-roads.csv.gz')
  const lines = namedRoadLines(zip)
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await lines.next()
      if (next.done)
        controller.close()
      else
        controller.enqueue(encoder.encode(`${next.value}\n`))
    },
  }).pipeThrough(new CompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>)
  await Bun.write(csv, new Response(body))

  await progress('writing Parquet')
  const tmp = `${out}.tmp`
  rmSync(tmp, { force: true })
  await duckdbExec(namedRoadsParquetSql(csv, tmp, product.version))
  renameSync(tmp, out)
  rmSync(csv, { force: true })
  rmSync(zip, { force: true })
  return out
}
