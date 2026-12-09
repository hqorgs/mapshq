/**
 * OpenAddresses European gap staging (#24, licence row S35).
 *
 * OpenAddresses aggregates public address files under each publisher's own
 * licence. Under S35 (docs/legal/data-licences.md):
 *  - No source is ingested on OpenAddresses' metadata alone; each entry must
 *    cite an approved/conditional publisher licence row.
 *  - Share-alike sources (`shareAlike: true`) are strictly excluded so they
 *    never enter conflation (#33).
 *  - Blocked countries (PT under S21, LI under S25) are never admitted.
 */

import type { SourceRule } from './index'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { duckdbExec } from '../duckdb'

export const OPENADDRESSES_FILE = 'openaddresses.parquet'
export const OPENADDRESSES_VERSION_KEY = 'mapshq.openaddresses.version'
export const OPENADDRESSES_BATCH_BASE = 'https://batch.openaddresses.io/api'

export const OPENADDRESSES_COLUMNS = [
  'source_key',
  'country',
  'LON',
  'LAT',
  'NUMBER',
  'STREET',
  'UNIT',
  'CITY',
  'DISTRICT',
  'REGION',
  'POSTCODE',
  'ID',
  'HASH',
] as const

export const OPENADDRESSES_INPUT_COLUMNS: Readonly<Record<string, string>> = Object.fromEntries(
  OPENADDRESSES_COLUMNS.map(col => [col, col === 'LAT' || col === 'LON' ? 'DOUBLE' : 'VARCHAR']),
)

export interface OpenAddressesSourceEntry {
  /** OpenAddresses source path, e.g. `es/countrywide` or `de/bw/statewide`. */
  sourceKey: string
  /** ISO 3166-1 alpha-2 country code. */
  country: string
  /** Reviewed MapsHQ DataSource slug matching the publisher licence row. */
  slug: string
  /** Licence table row in docs/legal/data-licences.md (e.g. `S12`..`S27`). */
  licenceRow: string
  /** Whether the publisher licence carries a share-alike obligation (must be false for conflation). */
  shareAlike: boolean
  /** Approval status from docs/legal/data-licences.md. */
  status: 'approved' | 'conditional' | 'blocked'
  /** Why this source is admitted or skipped relative to Overture. */
  note: string
}

/**
 * Reviewed European OpenAddresses sources matching the same publisher licences
 * approved in docs/legal/data-licences.md (S12–S27). Blocked sources (PT S21,
 * LI S25) and any share-alike sources are listed explicitly as `blocked` so
 * the licence filter rejects them deterministically.
 */
export const OPENADDRESSES_EUROPEAN_SOURCES: readonly OpenAddressesSourceEntry[] = [
  {
    sourceKey: 'es/cat-countrywide',
    country: 'ES',
    slug: 'overture-es-ign',
    licenceRow: 'S13',
    shareAlike: false,
    status: 'conditional',
    note: 'Spanish regional cadastral/CartoCiudad gap fill published under IGN CC BY 4.0 (S13).',
  },
  {
    sourceKey: 'it/anncsu-gap',
    country: 'IT',
    slug: 'overture-it-anncsu',
    licenceRow: 'S12',
    shareAlike: false,
    status: 'conditional',
    note: 'Italian municipal address gap fill published under CC BY 4.0 matching ANNCSU (S12).',
  },
  {
    sourceKey: 'pl/countrywide-gap',
    country: 'PL',
    slug: 'overture-pl',
    licenceRow: 'S20',
    shareAlike: false,
    status: 'approved',
    note: 'Polish national PRG address gap fill under INSPIRE no-conditions (S20).',
  },
  {
    sourceKey: 'pt/countrywide',
    country: 'PT',
    slug: 'overture-pt-ine',
    licenceRow: 'S21',
    shareAlike: false,
    status: 'blocked',
    note: 'Blocked under S21: INE Portugal licence has not been verified.',
  },
  {
    sourceKey: 'li/countrywide',
    country: 'LI',
    slug: 'overture-li-ogd',
    licenceRow: 'S25',
    shareAlike: false,
    status: 'blocked',
    note: 'Blocked under S25: Liechtenstein OGD v2 licence text unavailable.',
  },
]

/** Returns true only when an OpenAddresses source entry passes licence and non-share-alike gates. */
export function isAdmissibleOpenAddressesSource(entry: OpenAddressesSourceEntry): boolean {
  if (entry.shareAlike)
    return false
  return entry.status === 'approved' || entry.status === 'conditional'
}

/** Source rules for `SOURCE_MAPPINGS['openaddresses']`, admitting only non-share-alike approved entries. */
export function openAddressesRulesForCountry(country: string): SourceRule[] {
  const cc = country.toUpperCase()
  return OPENADDRESSES_EUROPEAN_SOURCES
    .filter(e => e.country === cc && isAdmissibleOpenAddressesSource(e))
    .map(e => ({ pattern: e.sourceKey, slug: e.slug }))
}

const quoteSql = (s: string): string => `'${s.replaceAll('\'', '\'\'')}'`

export interface PrepareOpenAddressesInput {
  /** Reviewed `sourceKey` from `OPENADDRESSES_EUROPEAN_SOURCES`. */
  sourceKey: string
  /** ISO alpha-2 country code. */
  country: string
  /** Local CSV file path for this OpenAddresses source. */
  csvPath: string
}

export interface PrepareOpenAddressesOptions {
  version: string
  dir: string
  inputs: readonly PrepareOpenAddressesInput[]
  /** Optional custom registry for testing. Defaults to `OPENADDRESSES_EUROPEAN_SOURCES`. */
  registry?: readonly OpenAddressesSourceEntry[]
}

/**
 * Validates every input against the licence-filtered registry (rejecting any
 * unknown, blocked, or share-alike entry) and writes a single Parquet file
 * ready for `stageCountry()`.
 */
export async function prepareOpenAddresses(options: PrepareOpenAddressesOptions): Promise<string> {
  const out = join(options.dir, OPENADDRESSES_FILE)
  if (existsSync(out))
    return out

  const registry = options.registry ?? OPENADDRESSES_EUROPEAN_SOURCES
  const byKey = new Map(registry.map(e => [e.sourceKey, e]))

  if (options.inputs.length === 0)
    throw new Error('prepareOpenAddresses requires at least one approved input file')

  const unions: string[] = []
  for (const input of options.inputs) {
    const entry = byKey.get(input.sourceKey)
    if (!entry)
      throw new Error(`OpenAddresses source "${input.sourceKey}" is not in the licence-reviewed registry (S35)`)
    if (entry.shareAlike)
      throw new Error(`OpenAddresses source "${input.sourceKey}" is share-alike and cannot enter conflation (S35)`)
    if (!isAdmissibleOpenAddressesSource(entry))
      throw new Error(`OpenAddresses source "${input.sourceKey}" is blocked under licence row ${entry.licenceRow}`)
    if (entry.country !== input.country.toUpperCase())
      throw new Error(`OpenAddresses source "${input.sourceKey}" belongs to ${entry.country}, not ${input.country}`)

    unions.push(`
      SELECT
        ${quoteSql(input.sourceKey)} AS source_key,
        ${quoteSql(entry.country)} AS country,
        TRY_CAST("LON" AS DOUBLE) AS "LON",
        TRY_CAST("LAT" AS DOUBLE) AS "LAT",
        CAST("NUMBER" AS VARCHAR) AS "NUMBER",
        CAST("STREET" AS VARCHAR) AS "STREET",
        CAST("UNIT" AS VARCHAR) AS "UNIT",
        CAST("CITY" AS VARCHAR) AS "CITY",
        CAST("DISTRICT" AS VARCHAR) AS "DISTRICT",
        CAST("REGION" AS VARCHAR) AS "REGION",
        CAST("POSTCODE" AS VARCHAR) AS "POSTCODE",
        CAST("ID" AS VARCHAR) AS "ID",
        CAST("HASH" AS VARCHAR) AS "HASH"
      FROM read_csv(${quoteSql(input.csvPath)}, header = true, all_varchar = true, ignore_errors = true, null_padding = true)
      WHERE TRY_CAST("LAT" AS DOUBLE) IS NOT NULL
        AND TRY_CAST("LON" AS DOUBLE) IS NOT NULL
    `)
  }

  mkdirSync(options.dir, { recursive: true })
  const workDir = join(options.dir, '.work')
  mkdirSync(workDir, { recursive: true })
  try {
    await duckdbExec(`
      COPY (
        ${unions.join('\nUNION ALL\n')}
      ) TO ${quoteSql(out)} (
        FORMAT PARQUET,
        COMPRESSION ZSTD,
        KV_METADATA { ${quoteSql(OPENADDRESSES_VERSION_KEY)}: ${quoteSql(options.version)} }
      )
    `)
    return out
  }
  finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}
