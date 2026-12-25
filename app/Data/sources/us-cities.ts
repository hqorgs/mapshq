/**
 * Address files US cities publish themselves (#305), for cities the National
 * Address Database has no houses in: 156 cities of more than 30,000 people, a
 * hole in the middle of suburbs that are covered.
 *
 * A city is staged only when it is listed in `US_CITY_SOURCES` with
 *
 *  - a licence row of its own, read at the publisher, that is approved or
 *    conditional and carries no share-alike (docs/legal/data-licences.md);
 *  - its own statement from the city's files to `US_CITIES_INPUT_COLUMNS`:
 *    no two cities publish the same columns.
 *
 * Cities replace their files daily, under one address, so there is no release
 * to pin. A version is a snapshot instead: the first build that asks for it
 * takes every city's files as they are, and keeps the result
 * (`KeptSources.ts`); every later build of that version reads the kept copy.
 * A changed list of cities needs a new version, and a kept copy of another
 * list is refused.
 *
 * Property files name owners. A statement reads only the columns it needs, and
 * nothing about a person is staged or kept.
 */

import type { KeptSource } from '../KeptSources'
import type { SourceRule } from './index'
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from '../duckdb'
import { keptSource } from '../KeptSources'
import { quoteSql } from '../Staging'
import { SourceMappingError } from './index'

export const US_CITIES_FILE = 'us-cities.parquet'
export const US_CITIES_VERSION_KEY = 'mapshq.us_cities.version'
/** The cities a snapshot holds, by their source keys. */
export const US_CITIES_LIST_KEY = 'mapshq.us_cities.sources'

/** The columns `prepareUsCities` writes and `us-cities.sql` reads. */
export const US_CITIES_INPUT_COLUMNS: Readonly<Record<string, string>> = {
  source_key: 'VARCHAR',
  source_id: 'VARCHAR',
  region: 'VARCHAR',
  district: 'VARCHAR',
  locality: 'VARCHAR',
  postcode: 'VARCHAR',
  street: 'VARCHAR',
  number: 'VARCHAR',
  unit: 'VARCHAR',
  lat: 'DOUBLE',
  lon: 'DOUBLE',
  placement: 'VARCHAR',
}

export interface UsCitySource {
  /** State and city, `us/wi/milwaukee`. */
  sourceKey: string
  /** The `DataSource` slug of its licence row. */
  slug: string
  licenceRow: string
  /** What the city publishes, by the name `sql` calls it. */
  files: Readonly<Record<string, { url: string, file: string }>>
  /** A SELECT over the downloaded files giving `US_CITIES_INPUT_COLUMNS` but the first. */
  sql: (path: (name: string) => string) => string
  /** Fewer addresses than this is a changed or cut-off file, not the city. */
  minRows: number
}

/** `N` as the word the National Address Database writes, so a street that crosses a city's limits is one street. */
const compassSql = (column: string): string => `CASE upper(trim(${column})) WHEN 'N' THEN 'North' WHEN 'S' THEN 'South' WHEN 'E' THEN 'East' WHEN 'W' THEN 'West' END`

/** Milwaukee's street types, from the city's data dictionary: `PK` is a parkway there, `LA` a lane. */
export const MILWAUKEE_STREET_TYPES: Readonly<Record<string, string>> = {
  AV: 'Avenue',
  BL: 'Boulevard',
  CR: 'Circle',
  CT: 'Court',
  DR: 'Drive',
  LA: 'Lane',
  PK: 'Parkway',
  PL: 'Place',
  RD: 'Road',
  SQ: 'Square',
  ST: 'Street',
  SV: 'Service Road',
  TR: 'Terrace',
  WA: 'Way',
}

/**
 * Milwaukee's Master Address Index lists every address of the city with its
 * postcode and tax key, without a position. The parcel map has the parcel of
 * each tax key, so an address lies on its parcel.
 *
 * `ADJ`, `AD` and `EXT` after a number mark the land beside a house, not a
 * house. A few rows carry an owner's postcode from another state.
 */
const MILWAUKEE: UsCitySource = {
  sourceKey: 'us/wi/milwaukee',
  slug: 'us-wi-milwaukee',
  licenceRow: 'S60',
  files: {
    addresses: { url: 'https://data.milwaukee.gov/dataset/566af1a6-0499-4766-a89e-2f2a4b4d6e2d/resource/9f905487-720e-4f30-ae70-b5ec8a2a65a1/download/mai.csv', file: 'mai.csv' },
    parcels: { url: 'https://data.milwaukee.gov/dataset/3e238aee-5a21-4e2f-8ae7-803440c5d88a/resource/83503103-1049-4bc6-851f-2597d9cf580e/download/parcelpolygontax.zip', file: 'parcels.zip' },
  },
  sql: path => `WITH parcels AS (
    SELECT Taxkey AS tax_key, ST_Transform(ST_PointOnSurface(geom), 'EPSG:32054', 'EPSG:4326', true) AS p
    FROM ST_Read(${quoteSql(`/vsizip/${path('parcels')}`)}) WHERE geom IS NOT NULL
  )
  SELECT a.RCD_NBR AS source_id, 'WI' AS region, 'Milwaukee County' AS district, 'Milwaukee' AS locality,
    CASE WHEN a.ZIP_CODE LIKE '53%' THEN left(a.ZIP_CODE, 5) END AS postcode,
    concat_ws(' ', ${compassSql('a.DIR')}, trim(a.STREET), CASE trim(a.STTYPE) ${Object.entries(MILWAUKEE_STREET_TYPES).map(([code, word]) => `WHEN ${quoteSql(code)} THEN ${quoteSql(word)}`).join(' ')} END) AS street,
    concat(trim(a.HSE_NBR), trim(a.SFX)) AS number, nullif(trim(a.UNIT_NBR), '') AS unit,
    ST_Y(parcels.p) AS lat, ST_X(parcels.p) AS lon, 'parcel' AS placement
  FROM read_csv(${quoteSql(path('addresses'))}, header = true, all_varchar = true) a JOIN parcels ON parcels.tax_key = trim(a.TAXKEY)
  WHERE coalesce(trim(a.SFX), '') NOT IN ('ADJ', 'AD', 'EXT') AND trim(a.STREET) <> '' AND regexp_matches(trim(a.HSE_NBR), '^[1-9][0-9]*$')`,
  minRows: 250_000,
}

export const US_CITY_SOURCES: readonly UsCitySource[] = [MILWAUKEE]

export function usCityRules(sources: readonly UsCitySource[] = US_CITY_SOURCES): SourceRule[] {
  return sources.map(s => ({ pattern: s.sourceKey, slug: s.slug }))
}

const listOf = (sources: readonly UsCitySource[]): string => sources.map(s => s.sourceKey).sort().join(',')

export interface PrepareUsCitiesOptions {
  /** The snapshot's name, `YYYY-MM-DD` (config.mapshq.build.usCitiesVersion). */
  version: string
  dir: string
  /** Replaces the listed cities (tests). */
  sources?: readonly UsCitySource[]
  fetch?: typeof fetch
  /** Where a snapshot is kept; null keeps none. */
  kept?: KeptSource | null
  onProgress?: (message: string) => void | Promise<void>
}

async function download(url: string, to: string, get: typeof fetch, name: string): Promise<void> {
  const response = await get(url)
  if (!response.ok)
    throw new Error(`${name}: ${url} answered ${response.status}`)
  await Bun.write(to, response)
  const size = Number(response.headers.get('content-length') ?? 0)
  if (size > 0 && !response.headers.get('content-encoding') && statSync(to).size !== size)
    throw new Error(`${name}: received ${statSync(to).size} of ${size} bytes from ${url}`)
}

/** One snapshot of every listed city as Parquet (see the module comment); returns the file's path. */
export async function prepareUsCities(options: PrepareUsCitiesOptions): Promise<string> {
  const { version, dir } = options
  const sources = options.sources ?? US_CITY_SOURCES
  const out = join(dir, US_CITIES_FILE)
  if (existsSync(out))
    return out
  const kept = options.kept === undefined ? keptSource('us-cities', version, US_CITIES_FILE) : options.kept
  const progress = async (m: string): Promise<void> => { await options.onProgress?.(m) }
  const work = join(dir, '.work')
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  const part = join(work, US_CITIES_FILE)
  try {
    if (await kept?.fetch(part)) {
      const [held] = await Array.fromAsync(duckdbRows<{ list: string }>(`SELECT decode(value) AS list FROM parquet_kv_metadata(${quoteSql(part)}) WHERE decode(key) = ${quoteSql(US_CITIES_LIST_KEY)}`))
      if (held?.list !== listOf(sources))
        throw new SourceMappingError(`The kept US city files of ${version} hold ${held?.list || 'no list of cities'}, not ${listOf(sources)}. Set MAPS_US_CITIES_VERSION to today to take a new snapshot`)
      await progress(`using the kept US city files of ${version}`)
      renameSync(part, out)
      return out
    }

    const selects: string[] = []
    for (const [i, source] of sources.entries()) {
      await progress(`downloading ${source.sourceKey}`)
      const paths = new Map<string, string>()
      for (const [name, { url, file }] of Object.entries(source.files)) {
        const to = join(work, `${i}-${file}`)
        await download(url, to, options.fetch ?? fetch, source.sourceKey)
        paths.set(name, to)
      }
      const city = join(work, `${i}.parquet`)
      const columns = Object.keys(US_CITIES_INPUT_COLUMNS).filter(c => c !== 'source_key')
      await duckdbExec(`INSTALL spatial; LOAD spatial; COPY (SELECT ${quoteSql(source.sourceKey)} AS source_key, ${columns.map(c => `CAST(${c} AS ${US_CITIES_INPUT_COLUMNS[c]}) AS ${c}`).join(', ')} FROM (${source.sql(name => paths.get(name)!)})) TO ${quoteSql(city)} (FORMAT PARQUET)`)
      const [counted] = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*) AS n FROM read_parquet(${quoteSql(city)}) WHERE lat IS NOT NULL AND lon IS NOT NULL`))
      if (Number(counted?.n ?? 0) < source.minRows)
        throw new SourceMappingError(`${source.sourceKey} gave ${Number(counted?.n ?? 0)} addresses, fewer than the ${source.minRows} expected; review its files and its mapping`)
      await progress(`${source.sourceKey}: ${Number(counted!.n)} addresses`)
      selects.push(`SELECT * FROM read_parquet(${quoteSql(city)})`)
    }
    await duckdbExec(`COPY (SELECT * FROM (${selects.join(' UNION ALL ')}) ORDER BY source_key, street, number, unit, source_id) TO ${quoteSql(part)} (FORMAT PARQUET, COMPRESSION ZSTD, KV_METADATA { ${quoteSql(US_CITIES_VERSION_KEY)}: ${quoteSql(version)}, ${quoteSql(US_CITIES_LIST_KEY)}: ${quoteSql(listOf(sources))} })`)
    renameSync(part, out)
  }
  finally {
    rmSync(work, { recursive: true, force: true })
  }
  await kept?.keep(out)
  return out
}
