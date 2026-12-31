/**
 * Hamlets and farms that no street of a country's register names (#486).
 *
 * In much of Bavaria a street has no name, and a house is numbered under its
 * hamlet or farm: `Haidling 2, 85567 Grafing`. The state's landscape model has
 * the larger ones as streets (app/Data/sources/de-by-streets.ts); GeoNames
 * (licence row S30) lists some 14,000 smaller ones. The other fifteen Länder publish
 * their addresses, so there a hamlet has its houses already.
 *
 * Runs after the country's sources are staged and before conflation, like the
 * steps for missing streets (app/Data/StreetGaps.ts, app/Data/UnlistedStreets.ts),
 * and stages one street-only row per hamlet.
 *
 *   <build>/hamlets/country=DE/hamlets.parquet     the hamlets
 *   <build>/stage/country=DE/hamlets.parquet       the same as staged rows
 *
 * **Left out:**
 * - a village with streets: `STREETS_AROUND` or more within `STREET_NEAR_M`. One
 *   or two may be the next village's, or a road that passes;
 * - one the register knows within about `NAME_CELL_KM`, as a street or as the
 *   village around one, by the same name, a longer or shorter one (`Neuses` and
 *   `Neuses am Sand`) or one a letter off (`Endfellen` and `Endfelln`);
 * - the town itself.
 *
 * **Town.** GeoNames gives the municipality's official number. Its name is the
 * one most of the places with that number have on the street nearest to them, so
 * it is written as the register writes it.
 */

import type { SourceMapping } from './sources'
import type { StageReport } from './Staging'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { foldText } from '../Search/normalize'
import { duckdbExec, duckdbRows } from './duckdb'
import { countryTableLines } from './GeoNames'
import { freshWriter } from './sink'
import { SourceMappingError } from './sources'
import { TOWN_ABBREVIATIONS } from './sources/de-by-streets'
import { quoteSql, sha256File, stageCountry, stageDir, stagedFile, stageReportFile } from './Staging'

/** Bump when the hamlets change for the same input. */
export const HAMLETS_VERSION = 1

/** The part of a country whose register has no houses, by its region code in the staged rows and GeoNames' own. */
const PARTS: Readonly<Record<string, { region: string, admin1: string }>> = { DE: { region: 'BY', admin1: '02' } }
export const hasHamlets = (country: string): boolean => country.toUpperCase() in PARTS

/** GeoNames' kinds of place that are hamlets and farms; a town's quarters and what is gone are not. */
const KINDS: ReadonlySet<string> = new Set(['PPL', 'PPLF', 'PPLL', 'FRM', 'FRMS'])

/** This many streets this near are a village's own. */
export const STREETS_AROUND = 3
export const STREET_NEAR_M = 300
/** The same name within about this distance is the same place. */
export const NAME_CELL_KM = 1.5
const VERSION_KEY = 'mapshq.hamlets.version'

export interface Hamlet { id: number, name: string, fold: string, code: string, lat: number, lon: number }

/** `Wolfersdorf b. Kastl` is Wolfersdorf bei Kastl, as the state's own list writes it out. */
const inFull = (name: string): string => TOWN_ABBREVIATIONS.reduce((text, [pattern, full]) => text.replace(new RegExp(pattern, 'g'), full), name)

/** The hamlets and farms of a batch of GeoNames' lines. */
export function hamletsOf(country: string, lines: readonly string[]): Hamlet[] {
  const part = PARTS[country.toUpperCase()]
  return lines.flatMap((line) => {
    const f = line.split('\t')
    const name = inFull(f[1]?.trim() ?? '')
    // A name in brackets or with a digit is a note, as `Segelfluggelände 2` is.
    return part && f[10] === part.admin1 && f[13] && KINDS.has(f[7]!) && /^\p{Lu}[^\d()/,]+$/u.test(name)
      ? [{ id: Number(f[0]), name, fold: foldText(name), code: f[13], lat: Number(f[4]), lon: Number(f[5]) }]
      : []
  })
}

/** The staged rows' mapping. Not in `SOURCE_MAPPINGS`: it runs after them, as `UNLISTED_STREETS_MAPPING` does. */
export const HAMLETS_MAPPING: SourceMapping = {
  name: 'hamlets',
  providers: ['geonames'],
  input: () => {
    throw new SourceMappingError('hamlets stages the file findHamlets writes; pass it as input')
  },
  s3: false,
  inputColumns: { record: 'VARCHAR', street: 'VARCHAR', region: 'VARCHAR', locality: 'VARCHAR', lat: 'DOUBLE', lon: 'DOUBLE' },
  sourceSlugs: country => hasHamlets(country) ? [{ pattern: 'geonames', slug: `geonames-${country.toLowerCase()}` }] : [],
  checkSchemaVersion: (metadata) => {
    const version = metadata[VERSION_KEY]
    if (!version)
      throw new SourceMappingError('The hamlets have no version in their metadata; stage the file findHamlets writes')
    return version
  },
}

const hamletsDir = (buildDir: string, country: string): string => join(buildDir, 'hamlets', `country=${country}`)
export const hamletsFile = (buildDir: string, country: string): string => join(hamletsDir(buildDir, country), 'hamlets.parquet')
const reportFile = (buildDir: string, country: string): string => join(hamletsDir(buildDir, country), 'hamlets.json')

const cell = (km: number): string => `CAST(floor(lat / ${km / 111.32}) AS INTEGER) AS cy, CAST(floor(lon / ${km / 73.5}) AS INTEGER) AS cx`
/** The hamlets with the cells of `km` around each. */
const spread = (km: number): string => `(SELECT * REPLACE (cy + dy AS cy, cx + dx AS cx) FROM (SELECT *, ${cell(km)} FROM h), (SELECT unnest([-1, 0, 1]) AS dy), (SELECT unnest([-1, 0, 1]) AS dx))`
const metres = '111320 * sqrt(pow(s.lat - q.lat, 2) + pow((s.lon - q.lon) * cos(radians(q.lat)), 2))'

/** The statements that write the hamlets no staged street names. */
export function hamletsSql(input: { streets: string, names: string, hamlets: string, region: string, out: string, version: string }): string {
  return `
CREATE TEMP TABLE names AS SELECT * FROM read_json(${quoteSql(input.names)}, format = 'newline_delimited', columns = {name: 'VARCHAR', fold: 'VARCHAR'});
CREATE TEMP TABLE h AS SELECT * FROM read_json(${quoteSql(input.hamlets)}, format = 'newline_delimited', columns = {id: 'BIGINT', name: 'VARCHAR', fold: 'VARCHAR', code: 'VARCHAR', lat: 'DOUBLE', lon: 'DOUBLE'});
CREATE TEMP TABLE r AS
  SELECT street, district, locality, lat, lon, s.fold AS street_fold, d.fold AS district_fold
  FROM (SELECT DISTINCT street, district, locality, lat, lon FROM ${input.streets} WHERE region = ${quoteSql(input.region)} AND locality IS NOT NULL) JOIN names s ON s.name = street LEFT JOIN names d ON d.name = district;
-- The town of the street nearest to each hamlet, how many streets are around it, and whether one is called nearly like it.
CREATE TEMP TABLE nearest AS
  SELECT q.id, any_value(q.code) AS code, arg_min(s.locality, (${metres}, s.locality)) AS locality,
    count(DISTINCT s.street) FILTER (${metres} <= ${STREET_NEAR_M}) AS streets,
    coalesce(bool_or(length(q.fold) > 4 AND (damerau_levenshtein(q.fold, s.street_fold) < 2 OR damerau_levenshtein(q.fold, s.district_fold) < 2)), false) AS alike
  FROM ${spread(NAME_CELL_KM)} q JOIN (SELECT *, ${cell(NAME_CELL_KM)} FROM r) s ON s.cy = q.cy AND s.cx = q.cx GROUP BY q.id;
CREATE TEMP TABLE towns AS
  SELECT code, locality FROM (SELECT code, locality, row_number() OVER (PARTITION BY code ORDER BY count(*) DESC, locality) AS place FROM nearest GROUP BY code, locality) WHERE place = 1;
-- Names around, joined on their first word: the rest may be longer on either side.
CREATE TEMP TABLE around AS
  SELECT DISTINCT fold, split_part(fold, ' ', 1) AS word, ${cell(NAME_CELL_KM)}
  FROM (SELECT street_fold AS fold, lat, lon FROM r UNION ALL SELECT district_fold, lat, lon FROM r WHERE district_fold IS NOT NULL);
CREATE TEMP TABLE known AS
  SELECT DISTINCT q.id FROM ${spread(NAME_CELL_KM)} q JOIN around s ON s.word = split_part(q.fold, ' ', 1) AND s.cy = q.cy AND s.cx = q.cx
  WHERE q.fold = s.fold OR starts_with(q.fold, s.fold || ' ') OR starts_with(s.fold, q.fold || ' ');
CREATE TEMP TABLE found AS
  SELECT h.*, towns.locality FROM h JOIN towns USING (code) JOIN names ON names.name = towns.locality LEFT JOIN nearest USING (id) ANTI JOIN known USING (id)
  WHERE coalesce(nearest.streets, 0) < ${STREETS_AROUND} AND NOT coalesce(nearest.alike, false) AND h.fold <> names.fold AND NOT starts_with(names.fold, h.fold || ' ');
COPY (
  SELECT 'geonames-' || id AS record, name AS street, ${quoteSql(input.region)} AS region, locality, lat, lon FROM found ORDER BY locality, name, id
) TO ${quoteSql(input.out)} (FORMAT parquet, COMPRESSION zstd, KV_METADATA {'${VERSION_KEY}': ${quoteSql(input.version)}});
COPY (SELECT (SELECT count(*) FROM h) AS hamlets, (SELECT count(*) FROM known) AS known, (SELECT count(*) FROM found) AS added) TO ${quoteSql(`${input.out}.counts.json`)} (FORMAT json);`
}

export interface HamletsReport {
  hamletsVersion: number
  /** The day of the latest change in GeoNames' table. */
  version: string
  /** The staged files the hamlets were compared with, and GeoNames' own, by hash. */
  inputs: Record<string, string>
  hamlets: number
  known: number
  added: number
  seconds: number
}

export interface HamletsOptions {
  buildDir: string
  country: string
  /** Where GeoNames' tables are kept. */
  cacheDir: string
  fetch?: typeof fetch
}

/** Finds the country's hamlets without a street; `changed` is false when an earlier run's are current. */
export async function findHamlets(options: HamletsOptions): Promise<{ report: HamletsReport, changed: boolean }> {
  const started = performance.now()
  const { buildDir, cacheDir } = options
  const country = options.country.toUpperCase()
  const part = PARTS[country]
  if (!part)
    throw new Error(`${country} takes no hamlets from GeoNames: its register has their houses`)
  const dir = hamletsDir(buildDir, country)
  const staged = stageDir(buildDir, country)
  const files = existsSync(staged) ? [...new Bun.Glob('*.parquet').scanSync({ cwd: staged })].filter(file => file !== `${HAMLETS_MAPPING.name}.parquet`).sort() : []
  if (!files.length)
    throw new Error(`No staged streets in ${staged}: stage them first`)
  mkdirSync(dir, { recursive: true })
  const out = hamletsFile(buildDir, country)
  const [tmp, hamlets, names] = [`${out}.tmp`, join(dir, 'geonames.tmp.ndjson'), join(dir, 'names.tmp.ndjson')]
  try {
    let version = ''
    const found = freshWriter(hamlets)
    for await (const lines of countryTableLines(cacheDir, country, options.fetch)) {
      for (const line of lines) {
        const day = line.slice(line.lastIndexOf('\t') + 1).trim()
        if (day > version)
          version = day
      }
      for (const hamlet of hamletsOf(country, lines)) found.write(`${JSON.stringify(hamlet)}\n`)
    }
    await found.end()
    const inputs = Object.fromEntries(await Promise.all([
      ...files.map(async file => [file, await sha256File(join(staged, file))] as const),
      (async () => ['geonames', await sha256File(hamlets)] as const)(),
    ]))
    const earlier = existsSync(reportFile(buildDir, country)) && existsSync(out) ? await Bun.file(reportFile(buildDir, country)).json() as HamletsReport : undefined
    if (earlier?.hamletsVersion === HAMLETS_VERSION && JSON.stringify(earlier.inputs) === JSON.stringify(inputs))
      return { report: earlier, changed: false }

    const streets = `read_parquet([${files.map(file => quoteSql(join(staged, file))).join(', ')}], union_by_name = true)`
    // The fold is Bun's, never a SQL imitation of it.
    const writer = freshWriter(names)
    for await (const { name } of duckdbRows<{ name: string }>(`SELECT DISTINCT unnest([street, district, locality]) AS name FROM ${streets} WHERE region = ${quoteSql(part.region)}`))
      if (name) writer.write(`${JSON.stringify({ name, fold: foldText(name) })}\n`)
    await writer.end()
    await duckdbExec(hamletsSql({ streets, names, hamlets, region: part.region, out: tmp, version }))
    const counts = await Bun.file(`${tmp}.counts.json`).json() as Record<'hamlets' | 'known' | 'added', number>
    renameSync(tmp, out)
    const report: HamletsReport = {
      hamletsVersion: HAMLETS_VERSION,
      version,
      inputs,
      hamlets: Number(counts.hamlets),
      known: Number(counts.known),
      added: Number(counts.added),
      seconds: Math.round((performance.now() - started) / 1000),
    }
    await Bun.write(reportFile(buildDir, country), `${JSON.stringify(report, null, 2)}\n`)
    return { report, changed: true }
  }
  finally {
    for (const file of [hamlets, names, tmp, `${tmp}.counts.json`]) rmSync(file, { force: true })
  }
}

/** Stages the hamlets as street-only rows, replacing an earlier run's when they changed. */
export async function stageHamlets(options: { buildDir: string, country: string, version: string, changed: boolean, blockedSlugs: readonly string[], knownSlugs?: ReadonlySet<string> }): Promise<StageReport> {
  const { buildDir, version } = options
  const country = options.country.toUpperCase()
  if (options.changed) {
    rmSync(stagedFile(buildDir, country, HAMLETS_MAPPING.name), { force: true })
    rmSync(stageReportFile(buildDir, country, HAMLETS_MAPPING.name), { force: true })
  }
  const { report } = await stageCountry({
    buildDir,
    mapping: HAMLETS_MAPPING,
    country,
    version,
    input: hamletsFile(buildDir, country),
    blockedSlugs: options.blockedSlugs,
    ...(options.knownSlugs ? { knownSlugs: options.knownSlugs } : {}),
  })
  return report
}
