/**
 * Staging (#21): one source release, one country, into the common staging
 * schema (docs/data/staging-schema.md) as a Parquet file in the build's
 * working directory:
 *
 *   <build>/stage/country=<CC>/<mapping>.parquet
 *   <build>/stage/country=<CC>/<mapping>.json   (the run's report)
 *
 * The run checks the input's columns and schema version, counts rows per
 * source and per filter, refuses unknown per-record sources, drops blocked
 * sources and the filtered rows, and writes the file sorted by
 * `(source_slug, source_id)` so the same input always gives the same bytes.
 * A country whose report exists is skipped, which makes the step resumable.
 */

import type { DescribedColumn } from './StagingSchema'
import type { SourceMapping } from './sources'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { insideCountrySql, outsideRegionSql } from './CountryBounds'
import { duckdbExec, duckdbRows } from './duckdb'
import { northAmericanColumns } from './NorthAmericanNames'
import { readMappingSql, resolveSourceSlug, SourceMappingError } from './sources'
import { assertColumns, assertStagingColumns, PLACEMENT_VALUES, STAGED_POSTCODE_COLUMN_NAMES, STAGED_POSTCODE_COLUMNS, STAGING_COLUMN_NAMES, StagingSchemaError } from './StagingSchema'
import { readBackSql } from './WrongLetters'

/**
 * Bump when the staged output changes for the same input (2: the optional
 * `street_alt` column, #26; 3: a name with no letter or digit is no name; 4: a US, Canadian or German
 * record's only address level is its region, not its city, #22; 5: `Unincorporated` is no city, #236;
 * 6: a Canadian number without its `.0`, #292, and an
 * Estonian small place as the street, #293; 7: a Portuguese number without its `N`, #294;
 * 8: the US Virgin Islands are inside the US, #28;
 * 9: no street called "none" in Mexico, Portugal, Spain and Finland, #302; 10: nor in the US, #302;
 * 11: US cities' names out of capitals, #305, Spanish and Canadian names written forwards, and no German
 * record id for a house number; Italian accents, US lines taken apart and nothing said twice, #307;
 * New Jersey towns without their county, #314; Canadian street types written out, Serbian dates apart and
 * no doubled spaces or underscores, #317;
 * 12: a Mexican number without the older one, lot or floor behind it, and a US one without its flat, #307;
 * 13: a Canadian road's number behind its type, a French one's name behind it, and Prince Edward Island's route as its other name, #331;
 * American towns without their state, ZIP code or remarks and no house number before a street, French units out of the number, no leading zeros in Spain and Portugal, #307;
 * 14: a Czech village without street names as the street of its houses, #347;
 * 15: a Mexican street by its own type, not as a `CALLE AVENIDA`, #352, no postcode of zeros only,
 * no street name twice in two counties of California, #353, a Mexican street's second name as its other name, #354, and no American town called `COUNTY` or `03`, nor a county for the town of the mail, #366;
 * 16: no American town called by a post office's building, a code or with its state behind it, #374,
 * and no German street called a made-up number or by its district's letters, #375;
 * 17: a Portuguese house, block or entrance out of the number, and `98 100` as one building's, #321;
 * 18: no house numbers in a German street's name but Lübeck's courts in the number, no type twice in Poland, France and Italy,
 * and no Serbian street called "the name isn't recorded", #405;
 * 19: no American or Mexican postcode that is not five digits, #407;
 * 20: more ways to write that an American road has no name, #302;
 * 21: `COMEND`, `CONG` and `PRESID` in Portugal, and American towns called a building, an area or a number, #321, #374; 22: Mexico's
 * numbered nameless streets, `Privada Sin Nombre 736`, #302, no Italian house far from its region, #420, and
 * no Romanian town in Cyrillic, #421; 23: no American town that is only its state's letters, #374,
 * and no kind of unit before Missouri's streets, #428; 24: no postcode behind Pontorson's streets, no block of Carrollton
 * for a house, and no type twice in Portugal and France, #430, no `Tbd Road` in the United States, #302;
 * 25: no letter of the house number behind a Portuguese street, #435,
 * and no unit or remark behind an American one, #436; 26: the land of an Estonian road is the road, #451,
 * and an American flat is named once, #448; 27: Bulgaria's and Cyprus's streets in Latin letters are read with
 * their own script's, #459; 28: dotted and number-prefixed unit kinds before Missouri streets, #428;
 * 29: case-insensitive Estonian road-land and Italian region checks plus Carrollton and Pontorson edge cases, #451, #430, #420;
 * 30: American labels of two letters, and those behind a comma or a number sign, #436, Carrollton's
 * blocks of one word, #430, and no Romanian town that is only written in Cyrillic, #421;
 * 31: `5 DE FEB.` in Mexico is February, #438, and `Unname Rd`, `N/A` and `Hwy` are no American street, #302,
 * nor `(Hs.Nr. 1-52)` a part of a German one, #405; 32: no word of the register's own around a street of the
 * United States, Canada, France and Hungary, and `SALINES DE LES` turned round whole, #477; 33: Washington County's
 * number behind a name without a type, #436, no `Apt A` for a street in Missouri, #428, and more of Pontorson's
 * postcodes and of the kinds said twice in France and Portugal, #430; 34: a street of businesses that
 * two towns of one postcode have in one place is one, #478; 35: more of the registers' own words around a street of the
 * United States and Canada, small words behind Spanish names in every spelling, numbers before Hungarian streets, #477,
 * France's `métrique` in every town and Carrollton's blocks with a side, #430; 36: strip Philippine trailing
 * `cor.`/`corner` cross-street clauses so numbered corner businesses stay on their primary street, #406; 37: a block of
 * Carrollton whose row names no town, #430; 38: a kind once that Spain, Portugal and France give twice in another way,
 * and the Istrian streets that are one word in both languages, #430).
 */
export const STAGING_VERSION = 38

export const quoteSql = (s: string): string => `'${s.replaceAll('\'', '\'\'')}'`

/**
 * The mean of a column of degrees. A sum of fractions depends on the order they are added in, which changes from
 * run to run, so two builds of the same data differed in the last digit (#369). Whole ten-millionths do not.
 */
export const meanSql = (degrees: string): string => `(avg(CAST(round(${degrees} * 1e7) AS BIGINT)) / 1e7)`

export function assertCountry(code: string): string {
  if (!/^[A-Z]{2}$/.test(code))
    throw new Error(`Not an ISO 3166-1 alpha-2 code: ${code}`)
  return code
}

export function stageDir(buildDir: string, country: string): string {
  return join(buildDir, 'stage', `country=${assertCountry(country)}`)
}

/** A mapping's staged unit postcodes (`SourceMapping.postcodes`), outside the glob conflation reads. */
export function stagedPostcodesFile(buildDir: string, country: string, mapping: string): string {
  return join(stageDir(buildDir, country), 'postcodes', `${mapping}.parquet`)
}

/** Every mapping's staged unit postcodes of a country. */
export function stagedPostcodeFiles(buildDir: string, country: string): string[] {
  const dir = join(stageDir(buildDir, country), 'postcodes')
  return existsSync(dir) ? [...new Bun.Glob('*.parquet').scanSync({ cwd: dir })].sort().map(f => join(dir, f)) : []
}

export function stagedFile(buildDir: string, country: string, mapping: string): string {
  return join(stageDir(buildDir, country), `${mapping}.parquet`)
}

export function stageReportFile(buildDir: string, country: string, mapping: string): string {
  return join(stageDir(buildDir, country), `${mapping}.json`)
}

/** Substitutes `{{input}}` and `{{country}}` as quoted literals. Unknown placeholders are an error. */
export function renderMappingSql(sql: string, vars: { input: string, country: string }): string {
  return sql.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    if (name === 'input') return quoteSql(vars.input)
    if (name === 'country') return quoteSql(assertCountry(vars.country))
    throw new SourceMappingError(`Unknown placeholder {{${name}}} in mapping SQL`)
  })
}

/** Why a row is not staged, in the order the reasons are tested. */
export const DROP_REASONS = ['blocked', 'retired', 'outside_country', 'outside_region', 'no_street_or_locality', 'nameless_street'] as const
export type DropReason = typeof DROP_REASONS[number]

/** Reasons decided in SQL; `blocked` is decided per source key from the slug. */
const ROW_REASONS = ['retired', 'outside_country', 'outside_region', 'no_street_or_locality', 'nameless_street'] as const

const blank = (col: string): string => `(${col} IS NULL OR trim(${col}) = '')`

/** Name columns that hold nothing searchable unless they have a letter or digit. */
const NAME_COLUMNS = ['street', 'street_alt', 'locality', 'postal_city'] as const

/**
 * A value with no letter or digit (`-`, `?`, `…`: placeholders some sources
 * write for "none") folds to nothing, so it is no name: NULL, as if the source
 * had left it empty. The full build's first release failed on a street
 * document whose name folded to the empty string. Modifier letters (Lm, such
 * as U+02BB `ʻ`) do not count: folding drops them too.
 */
const letters = (col: string): string => `CASE WHEN regexp_matches(${col}, '[\\p{Lu}\\p{Ll}\\p{Lt}\\p{Lo}\\pN]') THEN CASE WHEN regexp_matches(${col}, '  |_') THEN trim(regexp_replace(${col}, '[ _]{2,}|_', ' ', 'g')) ELSE ${col} END END`

/** A street with a stray mark behind it: `chemin de fabre a gavet *`, `Cole Ave,` (#375). */
const unmarked = (col: string): string => `CASE WHEN regexp_matches(${col}, '[,*] *$') THEN nullif(rtrim(${col}, ' ,*'), '') ELSE ${col} END`

const named = (col: string): string => col.startsWith('street') ? `${unmarked(`(${letters(col)})`)} AS ${col}` : `${letters(col)} AS ${col}`

/** The mapped rows with a `drop_reason` per row for the row-level filters (NULL when kept). */
export function classifiedSql(mappingSql: string, country: string, nameless?: string): string {
  const columns = northAmericanColumns(country)
  const misplaced = outsideRegionSql(country, 'm.region', 'm.lon', 'm.lat')
  return `WITH written AS (
${mappingSql.trim().replace(/;\s*$/, '')}
), raw AS (
  SELECT * REPLACE (${NAME_COLUMNS.map(col => `${readBackSql(col)} AS ${col}`).join(', ')}) FROM written
), ${columns.length ? `named AS (
  SELECT * REPLACE (${NAME_COLUMNS.map(named).join(', ')}) FROM raw
), mapped AS (
  SELECT * REPLACE (${columns.join(', ')}) FROM named` : `mapped AS (
  SELECT * REPLACE (${NAME_COLUMNS.map(named).join(', ')}) FROM raw`}
)
SELECT
  m.*,
  CASE
    WHEN m.retired THEN 'retired'
    WHEN m.lat IS NULL OR m.lon IS NULL OR NOT ${insideCountrySql(country, 'm.lon', 'm.lat')} THEN 'outside_country'${misplaced ? `
    WHEN ${misplaced} THEN 'outside_region'` : ''}
    WHEN ${blank('m.street')} AND ${blank('m.locality')} AND ${blank('m.postal_city')} THEN 'no_street_or_locality'${nameless ? `
    WHEN regexp_matches(upper(trim(m.street)), ${quoteSql(nameless)}) THEN 'nameless_street'` : ''}
  END AS drop_reason
FROM mapped m`
}

export interface SourceKeyCount {
  source_key: string | null
  rows: number
  kept: number
  retired: number
  outside_country: number
  outside_region: number
  no_street_or_locality: number
  nameless_street: number
  bad_placement: number
}

/** Rows per source key and row-level drop reason, read without writing anything. */
export function countsSql(classified: string): string {
  return `SELECT
  source_key, count(*) AS rows,
  count(*) FILTER (WHERE drop_reason IS NULL) AS kept,
  ${ROW_REASONS.map(r => `count(*) FILTER (WHERE drop_reason = '${r}') AS ${r}`).join(',\n  ')},
  count(*) FILTER (WHERE drop_reason IS NULL AND (placement IS NULL OR placement NOT IN (${PLACEMENT_VALUES.map(quoteSql).join(', ')}))) AS bad_placement
FROM (${classified})
GROUP BY source_key
ORDER BY source_key`
}

/**
 * The staged file: kept rows of the staged source keys, `source_slug`
 * resolved, staging columns only, in a fixed order.
 */
export function copySql(classified: string, keySlugs: ReadonlyMap<string, string>, out: string): string {
  const values = [...keySlugs].map(([k, s]) => `(${quoteSql(k)}, ${quoteSql(s)})`).join(', ')
  const slugs = keySlugs.size
    ? `SELECT * FROM (VALUES ${values}) t(source_key, source_slug)`
    : 'SELECT CAST(NULL AS VARCHAR) AS source_key, CAST(NULL AS VARCHAR) AS source_slug WHERE false'
  return `COPY (
  WITH slugs AS (${slugs})
  SELECT ${STAGING_COLUMN_NAMES.join(', ')}
  FROM (${classified}) c
  JOIN slugs s USING (source_key)
  WHERE c.drop_reason IS NULL
  ORDER BY source_slug, locality, street, number, unit, source_id, lat, lon
) TO ${quoteSql(out)} (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 1000000)`
}

export interface StageReport {
  stagingVersion: number
  mapping: string
  country: string
  version: string
  input: string
  schemaVersion: string | null
  file: string
  bytes: number
  sha256: string
  rowsBefore: number
  rowsStaged: number
  dropped: Record<DropReason, number>
  /** Rows staged per `DataSource` slug. */
  sources: Record<string, number>
  /** The unit postcodes staged beside the rows, for a mapping that has them. */
  postcodes?: StagedPostcodes
  seconds: number
  stagedAt: string
}

export interface StageOptions {
  buildDir: string
  mapping: SourceMapping
  country: string
  /** Source release version, e.g. `2026-11-18.0`. */
  version: string
  /** Override the mapping's input (tests and local files). */
  input?: string
  /** Where a mapping with `prepare` fetches the release to; required for one, unless `input` is given. */
  sourceDir?: string
  /** Slugs whose rows are dropped (status not `approved` or `conditional`). */
  blockedSlugs: readonly string[]
  /** Slugs that exist in `DataSource`; a mapped slug outside it fails the run. Omit to skip the check. */
  knownSlugs?: ReadonlySet<string>
  /** Called between the steps of the run. */
  onProgress?: (percent: number, message: string) => void | Promise<void>
}

async function rows<T>(sql: string, s3: boolean): Promise<T[]> {
  return Array.fromAsync(duckdbRows<T>(sql, { s3 }))
}

export async function sha256File(file: string): Promise<string> {
  const hasher = new Bun.CryptoHasher('sha256')
  for await (const chunk of Bun.file(file).stream()) hasher.update(chunk)
  return hasher.digest('hex')
}

export async function readStageReport(buildDir: string, country: string, mapping: string): Promise<StageReport | undefined> {
  const file = stageReportFile(buildDir, country, mapping)
  return existsSync(file) ? await Bun.file(file).json() as StageReport : undefined
}

/** The source slugs staged for `country` by every mapping (Overture's, OS Open Names', …), sorted. */
export async function stagedSources(buildDir: string, country: string): Promise<string[]> {
  const dir = stageDir(buildDir, country)
  if (!existsSync(dir)) return []
  const slugs = new Set<string>()
  for await (const file of new Bun.Glob('*.json').scan({ cwd: dir })) {
    const report = await Bun.file(join(dir, file)).json() as StageReport
    for (const slug of Object.keys(report.sources ?? {})) slugs.add(slug)
  }
  return [...slugs].sort()
}

/** The version every staged report of `mapping` in the build was made from. */
export async function stagedVersions(buildDir: string, mapping: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const root = join(buildDir, 'stage')
  if (!existsSync(root)) return out
  for await (const file of new Bun.Glob(`country=*/${mapping}.json`).scan({ cwd: root })) {
    const report = await Bun.file(join(root, file)).json() as StageReport
    out.set(report.country, report.version)
  }
  return out
}

export class MixedReleaseError extends Error {
  constructor(mapping: string, wanted: string, existing: Map<string, string>) {
    super(`Build already holds ${mapping} rows from ${[...new Set(existing.values())].join(', ')} (${[...existing.keys()].join(', ')}); refusing to mix in ${wanted}`)
    this.name = 'MixedReleaseError'
  }
}

export interface StagedPostcodes {
  file: string
  sha256: string
  /** Codes in the source, and those staged. */
  rowsBefore: number
  rowsStaged: number
  dropped: { blocked: number, outside_country: number, no_code: number }
}

/**
 * Stages a mapping's unit postcodes (`SourceMapping.postcodes`): the same
 * slug rules and blocked sources as its rows, a point inside the country,
 * sorted by code.
 */
export async function stagePostcodes(options: { buildDir: string, mapping: SourceMapping, country: string, input: string, blockedSlugs: readonly string[] }): Promise<StagedPostcodes> {
  const { mapping, country, input } = options
  const spec = mapping.postcodes
  const s3 = input.startsWith('s3://')
  if (!spec)
    throw new SourceMappingError(`${mapping.name} has no unit postcodes`)
  const described = await rows<DescribedColumn>(`DESCRIBE SELECT * FROM read_parquet(${quoteSql(input)})`, s3)
  assertColumns(described, spec.inputColumns, { allowExtra: true, what: `${mapping.name} postcodes input` })
  const sql = renderMappingSql(readMappingSql(`${mapping.name}-postcodes`), { input, country }).trim().replace(/;\s*$/, '')
  const mapped = await rows<DescribedColumn>(`DESCRIBE ${sql}`, s3)
  const mappedColumns = Object.fromEntries(Object.entries(STAGED_POSTCODE_COLUMNS).filter(([name]) => name !== 'source_slug'))
  assertColumns(mapped, { source_key: 'VARCHAR', ...mappedColumns }, { what: `${mapping.name}-postcodes mapping` })

  const classified = `SELECT m.*, CASE
    WHEN ${blank('m.code')} THEN 'no_code'
    WHEN m.lat IS NULL OR m.lon IS NULL OR NOT ${insideCountrySql(country, 'm.lon', 'm.lat')} THEN 'outside_country'
  END AS drop_reason
FROM (${sql}) m`
  const counts = (await rows<{ source_key: string | null, rows: number, kept: number, no_code: number, outside_country: number }>(
    `SELECT source_key, count(*) AS rows, count(*) FILTER (WHERE drop_reason IS NULL) AS kept, count(*) FILTER (WHERE drop_reason = 'no_code') AS no_code, count(*) FILTER (WHERE drop_reason = 'outside_country') AS outside_country FROM (${classified}) GROUP BY source_key ORDER BY source_key`,
    s3,
  )).map(c => ({ ...c, rows: Number(c.rows), kept: Number(c.kept), no_code: Number(c.no_code), outside_country: Number(c.outside_country), slug: resolveSourceSlug(mapping.sourceSlugs(country), c.source_key) }))
  const unknown = counts.filter(c => c.slug === undefined)
  if (unknown.length > 0)
    throw new SourceMappingError(`${country}: ${mapping.name} postcodes from sources with no DataSource mapping: ${unknown.map(c => `${c.source_key ?? '(none)'} (${c.rows} rows)`).join(', ')}`)
  const blocked = new Set(options.blockedSlugs)
  const staged = counts.filter(c => !blocked.has(c.slug!))
  const keySlugs = staged.filter(c => c.source_key !== null).map(c => `(${quoteSql(c.source_key!)}, ${quoteSql(c.slug!)})`)
  const slugs = keySlugs.length ? `SELECT * FROM (VALUES ${keySlugs.join(', ')}) t(source_key, source_slug)` : 'SELECT CAST(NULL AS VARCHAR) AS source_key, CAST(NULL AS VARCHAR) AS source_slug WHERE false'

  const out = stagedPostcodesFile(options.buildDir, country, mapping.name)
  const tmp = `${out}.tmp`
  mkdirSync(dirname(out), { recursive: true })
  rmSync(tmp, { force: true })
  try {
    await duckdbExec(`SET preserve_insertion_order=true; COPY (
  WITH slugs AS (${slugs})
  SELECT ${STAGED_POSTCODE_COLUMN_NAMES.join(', ')}
  FROM (${classified}) c
  JOIN slugs s USING (source_key)
  WHERE c.drop_reason IS NULL
  ORDER BY code, source_slug, lat, lon
) TO ${quoteSql(tmp)} (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 1000000);`, { s3 })
    // The path's `country=CC` is not a column of the file.
    assertColumns(await rows<DescribedColumn>(`DESCRIBE SELECT * FROM read_parquet(${quoteSql(tmp)}, hive_partitioning = false)`, false), STAGED_POSTCODE_COLUMNS, { what: 'staged postcodes' })
    renameSync(tmp, out)
  }
  finally {
    rmSync(tmp, { force: true })
  }
  return {
    file: out,
    sha256: await sha256File(out),
    rowsBefore: counts.reduce((n, c) => n + c.rows, 0),
    rowsStaged: staged.reduce((n, c) => n + c.kept, 0),
    dropped: {
      blocked: counts.filter(c => blocked.has(c.slug!)).reduce((n, c) => n + c.rows, 0),
      outside_country: staged.reduce((n, c) => n + c.outside_country, 0),
      no_code: staged.reduce((n, c) => n + c.no_code, 0),
    },
  }
}

/**
 * Stages one country. Returns the existing report without doing anything
 * when the country is already staged from the same version.
 */
export async function stageCountry(options: StageOptions): Promise<{ report: StageReport, skipped: boolean }> {
  const { mapping, buildDir, version } = options
  const country = assertCountry(options.country)
  const progress = async (p: number, m: string): Promise<void> => { await options.onProgress?.(p, m) }

  const versions = await stagedVersions(buildDir, mapping.name)
  // Two publishers of one mapping each have versions of their own (`origin`).
  const origin = mapping.origin?.(country)
  const others = new Map([...versions].filter(([other, v]) => v !== version && mapping.origin?.(other) === origin))
  if (others.size > 0)
    throw new MixedReleaseError(mapping.name, version, others)

  const existing = await readStageReport(buildDir, country, mapping.name)
  if (existing && existsSync(existing.file))
    return { report: existing, skipped: true }

  const started = performance.now()
  let input = options.input
  if (!input && mapping.prepare) {
    if (!options.sourceDir)
      throw new SourceMappingError(`${mapping.name} fetches its release before staging; pass sourceDir`)
    await progress(2, `${country}: fetching ${mapping.name} ${version}`)
    input = await mapping.prepare(version, options.sourceDir, m => progress(3, `${country}: ${m}`), country)
  }
  input ??= mapping.input(version)
  const s3 = input.startsWith('s3://')

  await progress(5, `${country}: checking input columns`)
  const described = await rows<DescribedColumn>(`DESCRIBE SELECT * FROM read_parquet(${quoteSql(input)})`, s3)
  assertColumns(described, mapping.inputColumns, { allowExtra: true, what: `${mapping.name} input` })

  let schemaVersion: string | null = null
  if (mapping.checkSchemaVersion) {
    const [first] = await rows<{ file: string }>(`SELECT file FROM glob(${quoteSql(input)}) ORDER BY file LIMIT 1`, s3)
    if (!first)
      throw new SourceMappingError(`No input files match ${input}`)
    const kv = await rows<{ k: string, v: string }>(`SELECT decode(key) AS k, decode(value) AS v FROM parquet_kv_metadata(${quoteSql(first.file)})`, s3)
    schemaVersion = mapping.checkSchemaVersion(Object.fromEntries(kv.map(r => [r.k, r.v])))
  }

  const mappingSql = renderMappingSql(readMappingSql(mapping.name), { input, country })
  const mappedColumns = await rows<DescribedColumn>(`DESCRIBE ${mappingSql.trim().replace(/;\s*$/, '')}`, s3)
  assertColumns(mappedColumns, { source_key: 'VARCHAR' }, { allowExtra: true, what: `${mapping.name} mapping` })
  assertStagingColumns([{ column_name: 'source_slug', column_type: 'VARCHAR' }, ...mappedColumns.filter(c => c.column_name !== 'source_key')])

  const classified = classifiedSql(mappingSql, country, mapping.namelessStreets?.[country])

  await progress(20, `${country}: counting rows per source`)
  const counts = (await rows<SourceKeyCount>(countsSql(classified), s3)).map(c => ({
    ...c,
    rows: Number(c.rows),
    kept: Number(c.kept),
    retired: Number(c.retired),
    outside_country: Number(c.outside_country),
    outside_region: Number(c.outside_region),
    no_street_or_locality: Number(c.no_street_or_locality),
    bad_placement: Number(c.bad_placement),
  }))
  const rules = mapping.sourceSlugs(country)
  const resolved = counts.map(c => ({ ...c, slug: resolveSourceSlug(rules, c.source_key) }))
  const unknown = resolved.filter(c => c.slug === undefined)
  if (unknown.length > 0)
    throw new SourceMappingError(`${country}: ${mapping.name} rows from sources with no DataSource mapping: ${unknown.map(c => `${c.source_key ?? '(none)'} (${c.rows} rows)`).join(', ')}; map them in app/Data/sources after the licence review`)
  if (options.knownSlugs) {
    const missing = [...new Set(resolved.map(c => c.slug!).filter(s => !options.knownSlugs!.has(s)))]
    if (missing.length > 0)
      throw new SourceMappingError(`${country}: mapped slugs not in DataSource: ${missing.join(', ')}; run the DataSource seeder`)
  }
  const blocked = new Set(options.blockedSlugs)
  const staged = resolved.filter(c => !blocked.has(c.slug!))
  const badPlacement = staged.reduce((s, c) => s + c.bad_placement, 0)
  if (badPlacement > 0)
    throw new StagingSchemaError(`${country}: ${badPlacement} rows have a placement outside ${PLACEMENT_VALUES.join(', ')}`)
  const keySlugs = new Map(staged.filter(c => c.source_key !== null).map(c => [c.source_key!, c.slug!]))

  const out = stagedFile(buildDir, country, mapping.name)
  const tmp = `${out}.tmp`
  mkdirSync(dirname(out), { recursive: true })
  rmSync(tmp, { force: true })
  await progress(40, `${country}: writing staged rows`)
  try {
    await duckdbExec(`SET preserve_insertion_order=true; ${copySql(classified, keySlugs, tmp)};`, { s3 })
    // Validate what was written, not only what was planned.
    const written = await rows<DescribedColumn>(`DESCRIBE SELECT * FROM read_parquet(${quoteSql(tmp)})`, false)
    assertStagingColumns(written)
    renameSync(tmp, out)
  }
  finally {
    rmSync(tmp, { force: true })
  }

  let postcodes: StagedPostcodes | undefined
  if (mapping.postcodes && (mapping.postcodes.countries?.includes(country) ?? true)) {
    await progress(80, `${country}: staging unit postcodes`)
    postcodes = await stagePostcodes({ buildDir, mapping, country, input: mapping.postcodes.input(input), blockedSlugs: options.blockedSlugs })
  }

  await progress(90, `${country}: checksumming`)
  const blockedRows = resolved.filter(c => blocked.has(c.slug!)).reduce((s, c) => s + c.rows, 0)
  const dropped: Record<DropReason, number> = { blocked: blockedRows, retired: 0, outside_country: 0, outside_region: 0, no_street_or_locality: 0, nameless_street: 0 }
  for (const c of staged) {
    for (const r of ROW_REASONS) dropped[r] += c[r]
  }
  const sources: Record<string, number> = {}
  for (const c of staged) {
    if (c.kept > 0) sources[c.slug!] = (sources[c.slug!] ?? 0) + c.kept
  }
  const report: StageReport = {
    stagingVersion: STAGING_VERSION,
    mapping: mapping.name,
    country,
    version,
    input,
    schemaVersion,
    file: out,
    bytes: Bun.file(out).size,
    sha256: await sha256File(out),
    rowsBefore: counts.reduce((s, c) => s + c.rows, 0),
    rowsStaged: staged.reduce((s, c) => s + c.kept, 0),
    dropped,
    sources: Object.fromEntries(Object.entries(sources).sort(([a], [b]) => a.localeCompare(b))),
    ...(postcodes ? { postcodes } : {}),
    seconds: Math.round((performance.now() - started) / 1000),
    stagedAt: new Date().toISOString(),
  }
  await Bun.write(stageReportFile(buildDir, country, mapping.name), `${JSON.stringify(report, null, 2)}\n`)
  return { report, skipped: false }
}
