/**
 * OpenAddresses sources for countries Overture has no addresses in (#24, #27).
 *
 * OpenAddresses is a distributor: each file keeps its publisher's own licence
 * (licence row S35, docs/legal/data-licences.md). So a source is staged only
 * when it is listed here with
 *
 *  - a licence row of its own, read at the publisher, that is approved or
 *    conditional and carries no share-alike (which must never enter
 *    conflation, #33);
 *  - one pinned file and its SHA-256, so a build reads the bytes that were
 *    reviewed and measured, or fails;
 *  - its own cleaning step: publishers' files differ too much for one.
 *
 * Sources that were looked at and refused are in docs/data/openaddresses-europe.md.
 */

import type { SourceRule } from './index'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import municipalities from '../../../database/data/gr-municipalities.json'
import { duckdbExec, duckdbRows } from '../duckdb'
import { findZipEntry, zipEntryStream } from '../ZipEntry'

export const OPENADDRESSES_FILE = 'openaddresses.parquet'
export const OPENADDRESSES_VERSION_KEY = 'mapshq.openaddresses.version'

/**
 * The release a build pins: the newest upload among the sources below. It
 * changes only together with their pinned files, so it is not configuration.
 */
export const OPENADDRESSES_VERSION = '2026-09-29'

/** The columns `prepareOpenAddresses` writes and `openaddresses.sql` reads. */
export const OPENADDRESSES_INPUT_COLUMNS: Readonly<Record<string, string>> = {
  source_key: 'VARCHAR',
  source_id: 'VARCHAR',
  country: 'VARCHAR',
  locality: 'VARCHAR',
  postal_city: 'VARCHAR',
  street: 'VARCHAR',
  number: 'VARCHAR',
  lat: 'DOUBLE',
  lon: 'DOUBLE',
}

export interface OpenAddressesSource {
  /** OpenAddresses' path of the source, e.g. `gr/countrywide`. */
  sourceKey: string
  /** ISO 3166-1 alpha-2. */
  country: string
  /** The `DataSource` slug of its licence row. */
  slug: string
  /** The publisher's row in docs/legal/data-licences.md. */
  licenceRow: string
  shareAlike: boolean
  url: string
  sha256: string
  /** The CSV columns the cleaning step reads. */
  columns: readonly string[]
  /** A SELECT over `input` (a quoted CSV path) giving `OPENADDRESSES_INPUT_COLUMNS` but the first and third. */
  cleanSql: (input: string) => string
}

const quoteSql = (s: string): string => `'${s.replaceAll('\'', '\'\'')}'`

/**
 * A street name as the Greek register's owners type it: `&` for "and", runs
 * of spaces, a stray full stop at either end.
 */
const greekStreet = `trim(regexp_replace(replace(STREET, '&', ' ΚΑΙ '), '\\s+', ' ', 'g'))`

/** A house number: 1 to 999, a letter, a second number (`12`, `2Α`, `1-3`); `0` and longer codes are not one. */
const GREEK_NUMBER = '[1-9]\\d{0,2} ?\\p{L}?( ?[-/] ?[1-9]\\d{0,2} ?\\p{L}?)?'

/** Rural land named by its distribution or plot, not a street: `ΦΕΡΕΣ ΑΝΑΔΑΣΜΟΣ ΑΓΡ 1994`, `ΑΤ 155`. */
const GREEK_PLOT = '(^|\\s)(ΑΓΡ|ΑΓΡΟΤ\\S*|ΑΓΡΟΣ|ΟΤ|Ο\\.? ?Τ\\.?|ΑΤ|Α\\. ?Τ\\.?|ΤΕΜ\\S*|ΚΗΠ|ΣΥΝ|ΟΙΚ|ΟΙΚΟΠ\\S*|ΔΙΑΝΟΜΗ\\S*|ΑΝΑΔΑΣΜΟ\\S*|ΑΝΑΝΑΔΑΣΜΟ\\S*|ΠΡΑΞΗ|ΚΤΗΜΑΤ\\S*)(\\s|\\d|$)'

/** A name may lead with a date or a small number (`28ΗΣ ΟΚΤΩΒΡΙΟΥ`, `40 ΕΚΚΛΗΣΙΩΝ`); any other digit is a code. */
const GREEK_DATE = '^(.*\\s)?\\d{1,3} ?(ΗΣ|Η|ΟΥ|ΑΣ|Α|ΟΣ|ΩΝ)?\\.? \\p{L}{3,}[^\\d]*$'

/** A name joining two streets is one street when this many house numbers use it, a corner otherwise. */
const GREEK_JOINED_NUMBERS = 3

/**
 * The Hellenic Cadastre's addresses: what property owners declared, in
 * capitals without accents. About a third have no usable house number (land,
 * plots, corners) and are left out, as is anything whose street is a plot or
 * a code. The municipality's genitive (`ΔΗΜΟΣ ΚΟΜΟΤΗΝΗΣ`) becomes the name it
 * goes by (`Κομοτηνή`), with its seat as the postal city where that is
 * another town (`Πέλλα`, seat `Γιαννιτσά`).
 */
export function greekCadastreSql(input: string): string {
  const names = Object.entries(municipalities as Record<string, { register: string, name: string, town?: string }>)
    .map(([code, m]) => `(${quoteSql(code)}, ${quoteSql(m.name)}, ${m.town ? quoteSql(m.town) : 'NULL'})`)
  return `
WITH municipality(code, name, town) AS (VALUES ${names.join(', ')}),
raw AS (
  SELECT MUN_CODE, ${greekStreet} AS street,
    upper(regexp_replace(trim(NUMBER, ' ,.-_\`'), '\\s+', ' ', 'g')) AS number,
    TRY_CAST(LAT AS DOUBLE) AS lat, TRY_CAST(LON AS DOUBLE) AS lon
  FROM read_csv(${input}, header = true, all_varchar = true, quote = '"', escape = '"', delim = ',')
),
usable AS (
  SELECT DISTINCT * FROM raw
  WHERE lat IS NOT NULL AND lon IS NOT NULL
    AND regexp_full_match(number, ${quoteSql(GREEK_NUMBER)})
    AND regexp_matches(street, '\\p{L}{3}')
    AND NOT regexp_matches(street, ${quoteSql(GREEK_PLOT)})
    AND (NOT regexp_matches(street, '\\d') OR regexp_matches(street, ${quoteSql(GREEK_DATE)}))
),
joined AS (
  SELECT MUN_CODE, street FROM usable
  WHERE regexp_matches(street, '\\sΚΑΙ\\s|,')
  GROUP BY ALL HAVING count(DISTINCT number) < ${GREEK_JOINED_NUMBERS}
)
SELECT
  concat_ws(':', u.MUN_CODE, u.street, u.number, round(u.lat, 6), round(u.lon, 6)) AS source_id,
  -- A municipality missing from the table stops the build instead of staging streets without a town.
  coalesce(m.name, error('Greek municipality ' || coalesce(u.MUN_CODE, 'without a code') || ' is not in database/data/gr-municipalities.json')) AS locality,
  m.town AS postal_city, u.street, u.number, u.lat, u.lon
FROM usable u
LEFT JOIN municipality m ON m.code = u.MUN_CODE
ANTI JOIN joined j ON j.MUN_CODE = u.MUN_CODE AND j.street = u.street`
}

/**
 * OpenAddresses Philippines cleaning SQL (#406, licence row S92): reads
 * standard OpenAddresses CSV columns (`STREET`, `NUMBER`, `CITY`, `DISTRICT`,
 * `POSTCODE`, `LON`, `LAT`), drops rows outside the Philippine archipelago
 * bounds or without a usable street/house identifier, normalizes `Blk`/`Lot`
 * and `City of ...` prefixes, and validates 4-digit PH postal codes (1000-9811).
 *
 * Admitted to `OPENADDRESSES_SOURCES` only once a non-share-alike publisher
 * archive's licence is read and its SHA-256 is pinned (per licence row S35).
 */
export function phOpenAddressesSql(input: string): string {
  return `
WITH raw AS (
  SELECT
    trim(regexp_replace(coalesce(STREET, ''), '\\s+', ' ', 'g')) AS street,
    trim(regexp_replace(coalesce(NUMBER, ''), '\\s+', ' ', 'g')) AS number,
    trim(regexp_replace(regexp_replace(coalesce(CITY, ''), '^(?:City|Municipality) of ', '', 'i'), '\\s+', ' ', 'g')) AS city,
    trim(regexp_replace(coalesce(DISTRICT, ''), '\\s+', ' ', 'g')) AS barangay,
    TRY_CAST(LAT AS DOUBLE) AS lat,
    TRY_CAST(LON AS DOUBLE) AS lon
  FROM read_csv(${input}, header = true, all_varchar = true, quote = '"', escape = '"', delim = ',')
),
usable AS (
  SELECT DISTINCT * FROM raw
  WHERE lat BETWEEN 4.5 AND 21.2
    AND lon BETWEEN 116.8 AND 126.7
    AND regexp_matches(street, '\\p{L}{2}')
    AND city <> ''
    AND (number = '' OR regexp_full_match(lower(number), '^(?:[1-9]\\d{0,4}[a-z]?(?:[-/][1-9]\\d{0,4}[a-z]?)?|(?:blk|block)\\s*\\d{1,4}[a-z]?\\s*(?:lot|lt|l)\\s*\\d{1,4}[a-z]?|(?:lot|lt)\\s*\\d{1,4}[a-z]?)$'))
)
SELECT
  concat_ws(':', city, barangay, street, number, round(lat, 6), round(lon, 6)) AS source_id,
  city AS locality,
  nullif(barangay, '') AS postal_city,
  street,
  nullif(number, '') AS number,
  lat,
  lon
FROM usable`
}

export const OPENADDRESSES_SOURCES: readonly OpenAddressesSource[] = [
  {
    sourceKey: 'gr/countrywide',
    country: 'GR',
    slug: 'openaddresses-gr',
    licenceRow: 'S49',
    shareAlike: false,
    url: 'https://data.openaddresses.io/cache/uploads/jeffdefacto/2026-09-29-jcosp/gr_countrywide_addresses.csv.zip',
    sha256: '0df3fa4bbc3c17ff545397307672c0a26279c9d46c41af0b9aa33e0ec4e5fcdb',
    columns: ['STREET', 'NUMBER', 'MUN_CODE', 'LON', 'LAT'],
    cleanSql: greekCadastreSql,
  },
]

/** The rules from `source_key` to `DataSource` slug for one country. */
export function openAddressesRulesForCountry(country: string, sources: readonly OpenAddressesSource[] = OPENADDRESSES_SOURCES): SourceRule[] {
  return sources
    .filter(s => s.country === country.toUpperCase() && !s.shareAlike)
    .map(s => ({ pattern: s.sourceKey, slug: s.slug }))
}

export interface PrepareOpenAddressesOptions {
  /** Must be `OPENADDRESSES_VERSION`: another release has other files. */
  version: string
  dir: string
  /** Replaces the pinned sources (tests). */
  sources?: readonly OpenAddressesSource[]
  fetch?: typeof fetch
  onProgress?: (message: string) => void | Promise<void>
}

async function sha256Of(file: string): Promise<string> {
  const hasher = new Bun.CryptoHasher('sha256')
  for await (const chunk of Bun.file(file).stream()) hasher.update(chunk)
  return hasher.digest('hex')
}

/** Downloads every pinned source, checks it, cleans it, and writes the one Parquet file staging reads. */
export async function prepareOpenAddresses(options: PrepareOpenAddressesOptions): Promise<string> {
  if (options.version !== OPENADDRESSES_VERSION)
    throw new Error(`OpenAddresses is pinned to ${OPENADDRESSES_VERSION} (app/Data/sources/openaddresses.ts), not ${options.version}`)
  const out = join(options.dir, OPENADDRESSES_FILE)
  if (existsSync(out))
    return out

  const sources = options.sources ?? OPENADDRESSES_SOURCES
  for (const s of sources) {
    if (s.shareAlike)
      throw new Error(`OpenAddresses source ${s.sourceKey} is share-alike and cannot enter conflation (licence row S35)`)
  }

  const doFetch = options.fetch ?? fetch
  const workDir = join(options.dir, '.work')
  rmSync(workDir, { recursive: true, force: true })
  mkdirSync(workDir, { recursive: true })
  try {
    const selects: string[] = []
    for (const [i, source] of sources.entries()) {
      await options.onProgress?.(`downloading OpenAddresses ${source.sourceKey}`)
      const res = await doFetch(source.url)
      if (!res.ok || !res.body)
        throw new Error(`OpenAddresses ${source.sourceKey}: ${source.url} returned HTTP ${res.status}`)
      const zip = join(workDir, `${i}.zip`)
      await Bun.write(zip, res)
      const sha256 = await sha256Of(zip)
      if (sha256 !== source.sha256)
        throw new Error(`OpenAddresses ${source.sourceKey}: ${source.url} has SHA-256 ${sha256}, not the reviewed ${source.sha256}`)
      const entry = findZipEntry(zip, /\.csv$/i)
      if (!entry)
        throw new Error(`OpenAddresses ${source.sourceKey}: the archive holds no CSV file`)
      const csv = join(workDir, `${i}.csv`)
      await Bun.write(csv, new Response(zipEntryStream(zip, entry)))
      rmSync(zip)

      const header = await Array.fromAsync(duckdbRows<{ column_name: string }>(`DESCRIBE SELECT * FROM read_csv(${quoteSql(csv)}, header = true, all_varchar = true, quote = '"', escape = '"', delim = ',', sample_size = 1000)`))
      const missing = source.columns.filter(c => !header.some(h => h.column_name === c))
      if (missing.length)
        throw new Error(`OpenAddresses ${source.sourceKey} has no ${missing.join(', ')} column`)
      selects.push(`SELECT ${quoteSql(source.sourceKey)} AS source_key, source_id, ${quoteSql(source.country)} AS country, locality, postal_city, street, number, lat, lon FROM (${source.cleanSql(quoteSql(csv))})`)
    }
    await options.onProgress?.('converting OpenAddresses to Parquet')
    const part = join(workDir, OPENADDRESSES_FILE)
    await duckdbExec(`COPY (${selects.join('\nUNION ALL\n')}) TO ${quoteSql(part)} (FORMAT PARQUET, COMPRESSION ZSTD, KV_METADATA { ${quoteSql(OPENADDRESSES_VERSION_KEY)}: ${quoteSql(options.version)} })`)
    renameSync(part, out)
    return out
  }
  finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}
