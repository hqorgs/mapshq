/**
 * House numbers from Mexico's directory of economic units, the DENUE (#383), licence row S87.
 *
 * Mexico's addresses are INEGI's, and half of them have no number. INEGI also
 * lists 6.1 million establishments with the street, the outside number and a
 * point, one zipped CSV per state, renewed twice a year. Read are the kind and
 * the name of the street, the number and the point: never the name of an
 * establishment or its owner, its phone, e-mail, website or activity, nor the
 * inner number.
 *
 * The directory and the register often disagree about the kind of a street
 * (`Calle` or `Avenida`), so each line has several readings, the written one
 * first (app/Data/BusinessHouses.ts takes the first that is a street near).
 */

import type { KeptSource } from './KeptSources'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { again, answered } from './again'
import { duckdbExec, duckdbRows } from './duckdb'
import { keptSource } from './KeptSources'
import { quoteSql } from './Staging'
import { findZipEntry, zipEntryStream } from './ZipEntry'

/** `DataSource` slug of the directory. */
export const MEXICAN_BUSINESSES_SOURCE = 'inegi-mx-denue'
export const MEXICAN_BUSINESSES_URL = 'https://www.inegi.org.mx/app/descarga/?ti=6'
const fileUrl = (part: string): string => `https://www.inegi.org.mx/contenidos/masiva/denue/denue_${part}_csv.zip`

/** The 32 states by INEGI's number; the State of Mexico (15) comes in two files. */
export const DENUE_FILES: readonly string[] = Array.from({ length: 32 }, (_, i) => String(i + 1).padStart(2, '0')).flatMap(state => state === '15' ? ['15_1', '15_2'] : [state])

/** Fewer houses than this is a cut-off download. */
const LEAST = 2_000_000
/** The kinds a street is looked for under when its own finds none; the last is the name alone (`Prolongación Hidalgo`). */
const KINDS = ['CALLE', 'AVENIDA', 'BOULEVARD', 'CALZADA', 'PRIVADA', 'PROLONGACIÓN', 'CARRETERA', ''] as const

/** What follows a road's name: `MÉXICO - QUERÉTARO KM 9`, `CAMPO BELLO (CARRETERA A TUXCUECA)`. */
const AFTER_NAME = '(?i)[ ,]+(?:KM|KILOMETRO|KILÓMETRO)\\.? ?\\d.*$|\\s*\\([^)]*\\)?$'

/** One state's file as distinct houses: `kind`, `name`, `number`, `lat`, `lon`. */
export const denueSql = (csv: string, out: string): string => `COPY (
  SELECT DISTINCT kind, name, number || CASE WHEN regexp_matches(letter, '^[A-Z]$') THEN letter ELSE '' END AS number, round(lat, 5) AS lat, round(lon, 5) AS lon
  FROM (
    SELECT CASE WHEN regexp_matches(upper(trim(TIPO_VIAL)), '^(OTRO|NINGUNO)') THEN '' ELSE coalesce(upper(trim(TIPO_VIAL)), '') END AS kind, trim(regexp_replace(trim(regexp_replace(NOM_VIAL, '\\s+', ' ', 'g')), '${AFTER_NAME}', '', 'g')) AS name,
      regexp_extract(trim(NUMERO_EXT), '^0*([1-9]\\d{0,4})(?:\\.0+)?$', 1) AS number, coalesce(upper(trim(LETRA_EXT)), '') AS letter, TRY_CAST(LATITUD AS DOUBLE) AS lat, TRY_CAST(LONGITUD AS DOUBLE) AS lon
    FROM read_csv(${quoteSql(csv)}, header = true, all_varchar = true, quote = '"', escape = '"', strict_mode = false, max_line_size = 1000000, parallel = false)
  )
  WHERE number <> '' AND lat IS NOT NULL AND lon IS NOT NULL AND length(name) > 1 AND NOT regexp_matches(upper(name), '^(NINGUNO|NINGUNA|SIN NOMBRE|S/N|SN|SIN REFERENCIA|DOMICILIO CONOCIDO)\\b')
) TO ${quoteSql(out)} (FORMAT parquet, COMPRESSION zstd)`

export const mexicanBusinessesFile = (dir: string): string => join(dir, 'denue.parquet')

export interface PrepareMexicanBusinessesOptions {
  /** The snapshot's name, `YYYY-MM-DD` (config.mapshq.build.denueVersion). */
  version: string
  dir: string
  fetch?: typeof fetch
  /** Where a snapshot is kept; null keeps none. */
  kept?: KeptSource | null
  files?: readonly string[]
  least?: number
}

/** The directory's houses as Parquet: `line`, `reading` (0 for the street as written), `number`, `street`, `lat`, `lon`. */
export async function prepareMexicanBusinesses(options: PrepareMexicanBusinessesOptions): Promise<string> {
  const { version, dir } = options
  const out = mexicanBusinessesFile(dir)
  if (existsSync(out))
    return out
  const get = options.fetch ?? fetch
  const least = options.least ?? LEAST
  const kept = options.kept === undefined ? keptSource('denue', version, 'denue.parquet') : options.kept
  const work = join(dir, '.work')
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  const part = join(work, 'denue.parquet')
  try {
    if (await kept?.fetch(part)) {
      renameSync(part, out)
      return out
    }
    const states: string[] = []
    for (const name of options.files ?? DENUE_FILES) {
      const [zip, csv, houses] = ['zip', 'csv', 'parquet'].map(end => join(work, `${name}.${end}`)) as [string, string, string]
      await again(async () => {
        const response = await get(fileUrl(name))
        // A file that is not there answers 200 with a web page.
        if (!response.ok || !response.body || /html/.test(response.headers.get('content-type') ?? ''))
          throw answered(response.status, `DENUE: file ${name} answered ${response.status} and no archive`)
        await Bun.write(zip, response)
      })
      const entry = findZipEntry(zip, /(?:^|\/)conjunto_de_datos\/[^/]+\.csv$/i)
      if (!entry)
        throw new Error(`DENUE: file ${name} has no data file`)
      await Bun.write(csv, new Response(zipEntryStream(zip, entry).pipeThrough(new TextDecoderStream('windows-1252') as unknown as ReadableWritablePair<string, Uint8Array>).pipeThrough(new TextEncoderStream())))
      await duckdbExec(denueSql(csv, houses))
      rmSync(zip)
      rmSync(csv)
      states.push(houses)
    }
    const read = `read_parquet([${states.map(quoteSql).join(', ')}])`
    const [counted] = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*) AS n FROM ${read}`))
    if (Number(counted?.n ?? 0) < least)
      throw new Error(`DENUE: ${Number(counted?.n ?? 0)} houses, at least ${least} expected`)
    await duckdbExec(`COPY (
      SELECT line, k.i AS reading, number, trim(CASE WHEN k.i = 0 THEN h.kind ELSE k.other END || ' ' || name) AS street, lat, lon
      FROM (SELECT row_number() OVER (ORDER BY name, kind, number, lat, lon) AS line, * FROM ${read}) h, (VALUES (0, NULL), ${KINDS.map((kind, i) => `(${i + 1}, ${quoteSql(kind)})`).join(', ')}) k(i, other)
      WHERE k.i = 0 OR strip_accents(k.other) <> strip_accents(h.kind) ORDER BY line, reading
    ) TO ${quoteSql(part)} (FORMAT parquet, COMPRESSION zstd)`)
    renameSync(part, out)
  }
  finally {
    rmSync(work, { recursive: true, force: true })
  }
  await kept?.keep(out)
  return out
}
