/**
 * USDOT National Address Database (NAD) direct ingest (#23, licence row S33).
 *
 * Overture includes a snapshot of the NAD, but omits NAD's placement precision
 * and lifecycle (Retired) columns and lags behind fresh USDOT releases.
 * Staging the NAD directly complements Overture in US states where Overture
 * has gaps, keeps parcel centroids out of the `rooftop` placement bucket, and
 * filters retired addresses at staging time.
 */

import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from '../duckdb'
import { findZipEntry, zipEntryStream } from '../ZipEntry'

/**
 * USDOT publishes the NAD as one dataset, "National Address Database (NAD)
 * Text File", whose single file each quarterly compile replaces: there is no
 * archive of earlier releases to fetch by number. A release is therefore
 * named by its compile date (`2026-09-30`), and preparing it first checks that
 * the dataset still holds that compile.
 */
export const US_NAD_DATASET = 'fc2s-wawr'
export const US_NAD_METADATA_URL = `https://data.transportation.gov/api/views/${US_NAD_DATASET}.json`
export const US_NAD_DOWNLOAD_URL = `https://data.transportation.gov/download/${US_NAD_DATASET}/application%2Fx-zip-compressed`
export const US_NAD_FILE = 'us-nad.parquet'
export const US_NAD_VERSION_KEY = 'mapshq.us_nad.version'

/**
 * The NAD columns `us-nad.sql` reads, as USDOT's text file names them (release
 * 24, compiled 2026-09-30: `UUID`, `St_Name`, `Zip_Code`, `Post_City`, and a
 * `Lifecycle` with an `Expire` date rather than a `Retired` column). Preparing
 * a release checks the file's header for every one of them.
 */
export const US_NAD_COLUMNS = [
  'OID_',
  'UUID',
  'State',
  'County',
  'Inc_Muni',
  'Uninc_Comm',
  'Post_City',
  'Zip_Code',
  'St_PreMod',
  'St_PreDir',
  'St_PreTyp',
  'St_PreSep',
  'St_Name',
  'St_PosTyp',
  'St_PosDir',
  'St_PosMod',
  'AddNum_Pre',
  'Add_Number',
  'AddNum_Suf',
  'Building',
  'Floor',
  'Unit',
  'Room',
  'Seat',
  'Placement',
  'DateUpdate',
  'Lifecycle',
  'Expire',
  'Latitude',
  'Longitude',
] as const

export const US_NAD_INPUT_COLUMNS: Readonly<Record<string, string>> = Object.fromEntries([
  ...US_NAD_COLUMNS.map(col => [col, col === 'Latitude' || col === 'Longitude' ? 'DOUBLE' : 'VARCHAR']),
  ['Expired', 'BOOLEAN'],
])

const quoteSql = (s: string): string => `'${s.replaceAll('\'', '\'\'')}'`

/** Where a release is downloaded: the dataset's one file, whichever compile it holds. */
// eslint-disable-next-line pickier/no-unused-vars
export function usNadReleaseUrl(version: string): string {
  return US_NAD_DOWNLOAD_URL
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

/**
 * The compile the dataset holds now, as `YYYY-MM-DD`, from its description
 * ("... was compiled on September 30, 2026 by the US Department of
 * Transportation"). Null when the description no longer says.
 */
export function usNadCompileDate(description: string): string | null {
  const match = /compiled on ([A-Z][a-z]+) (\d{1,2}), (\d{4})/.exec(description)
  const month = match ? MONTHS.indexOf(match[1]!.toLowerCase()) : -1
  if (!match || month < 0)
    return null
  return `${match[3]}-${String(month + 1).padStart(2, '0')}-${match[2]!.padStart(2, '0')}`
}

/** The compile USDOT's dataset holds now. */
export async function currentUsNadRelease(doFetch: typeof fetch = fetch): Promise<string> {
  const res = await doFetch(US_NAD_METADATA_URL)
  if (!res.ok)
    throw new Error(`USDOT NAD metadata ${US_NAD_METADATA_URL} returned HTTP ${res.status}`)
  const compiled = usNadCompileDate(String(((await res.json()) as { description?: unknown }).description ?? ''))
  if (!compiled)
    throw new Error(`USDOT NAD metadata ${US_NAD_METADATA_URL} no longer says when the file was compiled`)
  return compiled
}

export interface PrepareUsNadOptions {
  /** NAD release: its compile date, `YYYY-MM-DD` (config.mapshq.build.usNadVersion). */
  version: string
  /** Working directory for the release's Parquet file. */
  dir: string
  /** Local CSV or ZIP path to read instead of fetching over HTTP. */
  localPath?: string
  /** Optional download URL override. */
  url?: string
  fetch?: typeof fetch
  onProgress?: (message: string) => void | Promise<void>
}

/**
 * Converts a USDOT NAD release archive (TXT/CSV inside a zip) or local CSV into
 * a typed Parquet file carrying `mapshq.us_nad.version` metadata.
 */
export async function prepareUsNad(options: PrepareUsNadOptions): Promise<string> {
  const out = join(options.dir, US_NAD_FILE)
  if (existsSync(out))
    return out

  mkdirSync(options.dir, { recursive: true })
  const workDir = join(options.dir, '.work')
  mkdirSync(workDir, { recursive: true })

  try {
    let csvPath = options.localPath
    if (!csvPath) {
      const doFetch = options.fetch ?? fetch
      if (!options.url) {
        // The dataset holds one compile at a time: refuse to stage another
        // under this release's name.
        const current = await currentUsNadRelease(doFetch)
        if (current !== options.version)
          throw new Error(`USDOT's NAD dataset now holds the ${current} compile, not ${options.version}; set MAPS_US_NAD_VERSION=${current} to build from it`)
      }
      const url = options.url ?? usNadReleaseUrl(options.version)
      await options.onProgress?.(`downloading NAD release ${options.version}`)
      const res = await doFetch(url)
      if (!res.ok || !res.body)
        throw new Error(`USDOT NAD download ${url} returned HTTP ${res.status}`)
      const archivePath = join(workDir, 'nad.zip')
      // Streamed to disk: the archive is 8.5 GB.
      await Bun.write(archivePath, res)
      csvPath = archivePath
    }

    let sourceCsv = csvPath
    if (csvPath.endsWith('.zip')) {
      const entry = findZipEntry(csvPath, /\.(?:csv|txt)$/i)
      if (!entry)
        throw new Error(`USDOT NAD archive ${csvPath} contains no CSV or TXT data file`)
      sourceCsv = join(workDir, 'nad.csv')
      await Bun.write(sourceCsv, new Response(zipEntryStream(csvPath, entry)))
    }

    // A renamed or missing column would otherwise surface as a DuckDB binder
    // error about the alias of the same name; say which columns are gone.
    const header = await Array.fromAsync(duckdbRows<{ column_name: string }>(`DESCRIBE SELECT * FROM read_csv(${quoteSql(sourceCsv)}, header = true, all_varchar = true, sample_size = 1000)`))
    const present = new Set(header.map(c => c.column_name))
    const missing = US_NAD_COLUMNS.filter(c => !present.has(c))
    if (missing.length)
      throw new Error(`USDOT NAD ${options.version} has no ${missing.join(', ')} column${missing.length > 1 ? 's' : ''}; its schema has changed (us-nad.sql reads ${US_NAD_COLUMNS.length} columns)`)

    await options.onProgress?.(`converting NAD ${options.version} to Parquet`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(options.version))
      throw new Error(`USDOT NAD release ${options.version} is not a compile date (YYYY-MM-DD)`)
    const selectCols = [...US_NAD_COLUMNS.map((col) => {
      if (col === 'Latitude' || col === 'Longitude')
        return `TRY_CAST("${col}" AS DOUBLE) AS "${col}"`
      return `CAST("${col}" AS VARCHAR) AS "${col}"`
    }),
    // Expired as of this compile, so the same release always stages the same rows.
    `coalesce(TRY_CAST(left(trim("Expire"), 10) AS DATE) <= DATE ${quoteSql(options.version)}, false) AS "Expired"`].join(', ')

    await duckdbExec(`
      COPY (
        SELECT ${selectCols}
        FROM read_csv(${quoteSql(sourceCsv)}, header = true, all_varchar = true, ignore_errors = true, null_padding = true)
        WHERE TRY_CAST("Latitude" AS DOUBLE) IS NOT NULL
          AND TRY_CAST("Longitude" AS DOUBLE) IS NOT NULL
      ) TO ${quoteSql(out)} (
        FORMAT PARQUET,
        COMPRESSION ZSTD,
        KV_METADATA { ${quoteSql(US_NAD_VERSION_KEY)}: ${quoteSql(options.version)} }
      )
    `)
    return out
  }
  finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

/**
 * Approximate US housing-unit baselines by state/territory (US Census ACS
 * 2023/2024 totals, rounded to thousands) used to measure per-state staged
 * address coverage and rank gap-fill priorities (#23).
 */
export const US_STATE_HOUSING_UNITS: Readonly<Record<string, number>> = {
  AL: 2_330_000,
  AK: 329_000,
  AZ: 3_190_000,
  AR: 1_390_000,
  CA: 14_750_000,
  CO: 2_610_000,
  CT: 1_540_000,
  DE: 465_000,
  DC: 365_000,
  FL: 10_320_000,
  GA: 4_540_000,
  HI: 568_000,
  ID: 805_000,
  IL: 5_460_000,
  IN: 2_980_000,
  IA: 1_440_000,
  KS: 1_295_000,
  KY: 2_030_000,
  LA: 2_110_000,
  ME: 750_000,
  MD: 2_560_000,
  MA: 3_040_000,
  MI: 4_620_000,
  MN: 2_550_000,
  MS: 1_330_000,
  MO: 2_820_000,
  MT: 530_000,
  NE: 865_000,
  NV: 1_330_000,
  NH: 650_000,
  NJ: 3_810_000,
  NM: 955_000,
  NY: 8_580_000,
  NC: 4_870_000,
  ND: 380_000,
  OH: 5_290_000,
  OK: 1_780_000,
  OR: 1_860_000,
  PA: 5_810_000,
  PR: 1_595_000,
  RI: 485_000,
  SC: 2_450_000,
  SD: 410_000,
  TN: 3_150_000,
  TX: 12_150_000,
  UT: 1_230_000,
  VT: 340_000,
  VA: 3_690_000,
  WA: 3_320_000,
  WV: 860_000,
  WI: 2_770_000,
  WY: 277_000,
}

export interface UsStateCoverageRow {
  state: string
  housingUnits: number
  stagedAddresses: number
  ratio: number
  shortfall: number
  status: 'covered' | 'partial' | 'gap'
}

/**
 * Ranks every US state/territory by address shortfall against Census housing
 * unit baselines. States under 0.50 ratio are flagged as `gap`; 0.50–0.85 as
 * `partial`; >= 0.85 as `covered`.
 */
export function rankUsStateShortfalls(countsByState: Readonly<Record<string, number>>): UsStateCoverageRow[] {
  const rows: UsStateCoverageRow[] = []
  for (const [state, housingUnits] of Object.entries(US_STATE_HOUSING_UNITS)) {
    const stagedAddresses = Math.max(0, Math.floor(countsByState[state] ?? 0))
    const ratio = housingUnits > 0 ? stagedAddresses / housingUnits : 0
    const shortfall = Math.max(0, housingUnits - stagedAddresses)
    const status: UsStateCoverageRow['status'] = ratio >= 0.85 ? 'covered' : ratio >= 0.5 ? 'partial' : 'gap'
    rows.push({ state, housingUnits, stagedAddresses, ratio: Number(ratio.toFixed(4)), shortfall, status })
  }
  return rows.sort((a, b) => b.shortfall - a.shortfall || a.ratio - b.ratio || a.state.localeCompare(b.state))
}

/** Counts staged US addresses per state (`region`) across one or more staged Parquet files. */
export async function analyzeUsStateCoverage(stagedParquetGlob: string): Promise<UsStateCoverageRow[]> {
  const counts: Record<string, number> = {}
  for await (const row of duckdbRows<{ state: string, n: number | bigint }>(`
    SELECT upper(trim(region)) AS state, count(*) AS n
    FROM read_parquet(${quoteSql(stagedParquetGlob)})
    WHERE country = 'US' AND region IS NOT NULL AND trim(region) != ''
    GROUP BY upper(trim(region))
  `)) {
    counts[row.state] = Number(row.n)
  }
  return rankUsStateShortfalls(counts)
}
