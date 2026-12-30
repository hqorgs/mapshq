/**
 * The release gate (#40): what a release must pass before `latest.json`
 * moves to it. It runs on the builder after the release is assembled and
 * its manifest written (#39), and checks three things:
 *
 * - **counts**: per country and count (`config.mapshq.gate.metrics`), the
 *   change from the last published release. A drop of more than
 *   `gate.maxDrop` fails; a rise of more than `gate.warnRise` is a warning.
 *   Fewer streets is only a warning where the old ones' ids lead to streets
 *   of this release: doubles were merged, and nothing is missing.
 *   A country the build was asked for that has no data fails.
 * - **structure**: the manifest is valid for this code (versions included),
 *   every file it lists is present with its sha256, each country has its
 *   streets shard and Tier 2 store, a sample of each store's addresses is
 *   found at its own coordinates (#240), and no street id names two streets.
 * - **relevance**: the golden queries of every country in the release, run
 *   through the real suggest pipeline against the release itself (its
 *   Tier 1 documents loaded into an index on the builder, its Tier 2 files
 *   opened read-only), judged by `config.mapshq.golden` like `maps:golden`.
 *
 * A failing release can still be accepted with `override`, which needs a
 * reason; the reason is kept in the report, on the build, and in
 * `latest.json`.
 */

import type { CoverageQaInput, CoverageQaReport, RoundTripSettings, TrendPoint } from '../Coverage/qa'
import type { GoldenReport, GoldenRow, GoldenSearch, GoldenThresholds, GoldenVerdict } from '../Search/golden'
import type { StreetIdCounts } from '../Search/redirects'
import type { StreetIndex } from '../Search/StreetIndex'
import type { CountryTime } from './BuildProgress'
import type { CountryCounts, ReleaseManifest } from './Manifest'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { log } from '@stacksjs/logging'
import { runCoverageQa } from '../Coverage/qa'
import { AddressStore } from '../Search/AddressStore'
import { loadBigTowns } from '../Search/BigTowns'
import { evaluateGolden, expandRows, judgeGolden } from '../Search/golden'
import { goldenRowsFor } from '../Search/goldenSearch'
import { openRedirects, readStreetIdCounts, REDIRECTS_FILE } from '../Search/redirects'
import { loadRelease } from '../Search/release'
import { suggestConfig } from '../Search/runtime'
import { suggest } from '../Search/suggest'
import { storeFileName } from '../Search/tier2/build'
import { cellProblem } from '../Search/tier2/checkCells'
import { shardOf } from './Clustering'
import { manifestProblems, verifyRelease } from './Manifest'

export const GATE_REPORT_FILE = 'gate.json'
export const GATE_MARKDOWN_FILE = 'gate.md'

export type GateMetric = 'addressPoints' | 'streets' | 'places' | 'postcodes'

export interface CountThresholds {
  maxDrop: number
  warnRise: number
  metrics: readonly GateMetric[]
}

export interface CountCheck {
  country: string
  metric: GateMetric
  previous: number | null
  current: number
  /** Signed change as a fraction of `previous` (-0.02 is a 2% drop); null without a previous count. */
  change: number | null
  verdict: 'ok' | 'warn' | 'fail'
}

export interface GateReport {
  release: string
  /** The release the counts were compared with; null for the first release. */
  previous: string | null
  at: string
  passed: boolean
  override?: { reason: string }
  failures: string[]
  warnings: string[]
  counts: CountCheck[]
  structure: string[]
  golden: { reports: GoldenReport[], verdict: GoldenVerdict, countriesWithoutQueries: string[] } | null
  /** What became of the street ids of the release before (#33); null for the first release. */
  ids?: { previous: string, countries: Record<string, StreetIdCounts> } | null
  /** The round-trip coverage QA (#43); written separately as `coverage.json`. */
  coverage: CoverageQaReport | null
  /** How long the gate's searches took against the loaded release (suggest end to end); absent when none ran. */
  latency?: SearchLatency
  /** How long each country and its steps took to build (#369); absent where the release was not built on this machine. */
  times?: CountryTime[]
}

/** Search timings: what the release's engine took to answer the gate's queries. */
export interface SearchLatency {
  engine: string
  queries: number
  p50Ms: number
  p95Ms: number
  maxMs: number
  /** The five slowest queries. */
  slowest: Array<{ q: string, ms: number }>
}

const seconds = (started: number): number => Math.round((performance.now() - started) / 1000)

/** Summarise per-query timings. */
export function summariseLatency(engine: string, timings: ReadonlyArray<{ q: string, ms: number }>): SearchLatency | undefined {
  if (!timings.length) return undefined
  const sorted = timings.map(t => t.ms).sort((a, b) => a - b)
  const at = (p: number): number => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!)
  return {
    engine,
    queries: timings.length,
    p50Ms: at(0.5),
    p95Ms: at(0.95),
    maxMs: Math.round(sorted[sorted.length - 1]!),
    slowest: [...timings].sort((a, b) => b.ms - a.ms).slice(0, 5).map(t => ({ q: t.q, ms: Math.round(t.ms) })),
  }
}

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' })

/** "France (FR)": how the report names a country. */
export function countryName(code: string): string {
  let name: string | undefined
  try {
    name = regionNames.of(code)
  }
  catch {
    name = undefined
  }
  return name && name !== code ? `${name} (${code})` : code
}

const METRIC_NAMES: Record<GateMetric, string> = { addressPoints: 'address points', streets: 'streets', places: 'places', postcodes: 'postcodes' }

function percent(fraction: number): string {
  return `${(fraction * 100).toFixed(fraction !== 0 && Math.abs(fraction) < 0.001 ? 3 : 1)}%`
}

/**
 * Compare each country's counts with the previous release. `expected` is the
 * countries the build was asked for: one of them with no counts fails. Of a
 * country the previous release had and this build did not cover, only the
 * places are compared, which come with every build (a partial build is not a
 * regression). `became` is what happened to the previous release's street ids:
 * a street that led to another was a double of it, so only those that lead
 * nowhere count as lost.
 */
export function compareCounts(current: Record<string, CountryCounts>, previous: Record<string, CountryCounts> | null, expected: readonly string[], thresholds: CountThresholds, became: Record<string, StreetIdCounts> = {}): { checks: CountCheck[], failures: string[], warnings: string[] } {
  const checks: CountCheck[] = []
  const failures: string[] = []
  const warnings: string[] = []
  for (const country of expected) {
    const counts = current[country]
    if (!counts || (counts.addressPoints === 0 && counts.streets === 0 && counts.places === 0 && counts.postcodes === 0))
      failures.push(`${countryName(country)} has no data in this release.`)
  }
  for (const country of Object.keys(current).sort()) {
    const before = previous?.[country]
    // Places come with every build, so a trial of some countries lists others without a street of theirs.
    const onlyPlaces = !expected.includes(country) && current[country]!.addressPoints === 0 && current[country]!.streets === 0
    for (const metric of thresholds.metrics) {
      if (onlyPlaces && metric !== 'places')
        continue
      const now = Number(current[country]![metric] ?? 0)
      const then = before ? Number(before[metric] ?? 0) : null
      const change = then ? (now - then) / then : null
      let verdict: CountCheck['verdict'] = 'ok'
      const ids = metric === 'streets' ? became[country] : undefined
      if (change !== null && change < -thresholds.maxDrop && ids && ids.gone <= (ids.kept + ids.moved + ids.gone) * thresholds.maxDrop) {
        verdict = 'warn'
        warnings.push(`${countryName(country)} has ${percent(-change)} fewer streets (${then!.toLocaleString('en')} → ${now.toLocaleString('en')}): ${ids.moved.toLocaleString('en')} old ones lead to another street now, ${ids.gone.toLocaleString('en')} lead nowhere.`)
      }
      else if (change !== null && change < -thresholds.maxDrop) {
        verdict = 'fail'
        failures.push(`${countryName(country)} lost ${percent(-change)} of its ${METRIC_NAMES[metric]} (${then!.toLocaleString('en')} → ${now.toLocaleString('en')}), more than the ${percent(thresholds.maxDrop)} allowed.`)
      }
      else if (then === 0 && now === 0) {
        verdict = 'ok'
      }
      else if (change !== null && change > thresholds.warnRise) {
        verdict = 'warn'
        warnings.push(`${countryName(country)} gained ${percent(change)} ${METRIC_NAMES[metric]} (${then!.toLocaleString('en')} → ${now.toLocaleString('en')}).`)
      }
      checks.push({ country, metric, previous: then, current: now, change, verdict })
    }
  }
  return { checks, failures, warnings }
}

/** The countries that lost more than `maxGone` of their street ids, in words. An id with a redirect is not lost. */
export function lostIds(countries: Record<string, StreetIdCounts>, maxGone: number): string[] {
  return Object.entries(countries).sort(([a], [b]) => a < b ? -1 : 1).flatMap(([country, { kept, moved, gone }]) => {
    const share = gone / (kept + moved + gone)
    return share > maxGone
      ? [`${countryName(country)}: ${percent(share)} of the last release's street ids lead nowhere now (${gone.toLocaleString('en')}), more than ${percent(maxGone)}. Whoever saved one gets "gone".`]
      : []
  })
}

/** The manifest, the files against it, and what each expected country needs. */
export async function checkStructure(dir: string, manifest: ReleaseManifest, expected: readonly string[]): Promise<string[]> {
  const problems = [...manifestProblems(manifest), ...await verifyRelease(dir, manifest)]
  const files = new Set(manifest.files.map(f => `${f.kind}:${f.shard}`))
  for (const country of expected) {
    if (!files.has(`streets:${shardOf(country)}`))
      problems.push(`${countryName(country)} has no streets shard (streets-${shardOf(country)}.jsonl.zst).`)
    if (!files.has(`addr:${country.toLowerCase()}`))
      problems.push(`${countryName(country)} has no Tier 2 store (addr-${country.toLowerCase()}.sqlite), so it would answer at street level only.`)
  }
  // Only a release whose files are what the manifest says is worth reading.
  if (problems.length) return problems
  for (const { kind, shard } of manifest.files) {
    if (kind !== 'addr' || !shard) continue
    try {
      const problem = cellProblem(join(dir, storeFileName(shard)))
      if (problem) problems.push(`${countryName(shard.toUpperCase())}: ${problem}`)
    }
    catch (error) {
      problems.push(`${countryName(shard.toUpperCase())}: ${storeFileName(shard)} cannot be read (${error instanceof Error ? error.message : String(error)}).`)
    }
  }
  return problems
}

export interface GoldenGateInput {
  dir: string
  release: string
  countries: readonly string[]
  index: StreetIndex
  thresholds: GoldenThresholds
  baseline?: Record<string, Partial<Record<'clean' | 'prefix' | 'typo', number>>>
  tolerance?: number
  seed?: number
  /** Where the golden files are; tests/golden by default. */
  goldenDir?: string
  /** Queries asked at once; 1 by default. */
  concurrency?: number
}

/** One result as the gate's checks read it. */
export interface ReleaseHit { id?: string, text: string, confidence?: string }
export type ReleaseSearch = (q: string, params?: { proximity?: { lat: number, lng: number }, countries?: string[], types?: GoldenRow['types'] }) => Promise<ReleaseHit[]>

/**
 * Runs `fn` against the release in `dir` as the API would serve it: its Tier
 * 1 documents loaded into `index` as `release`, its Tier 2 store opened
 * read-only, every query going through `suggest`. The index is dropped
 * afterwards.
 */
export async function withReleaseSearch<T>(index: StreetIndex, release: string, dir: string, fn: (search: ReleaseSearch) => Promise<T>, timings?: Array<{ q: string, ms: number }>, workers = 1): Promise<T> {
  const started = performance.now()
  await loadRelease(index, release, dir)
  log.info(`[gate] ${release} loaded into ${index.engine} in ${seconds(started)} s`)
  const store = await AddressStore.open({ path: dir, workers, timeoutMs: 2_000 })
  try {
    const towns = await loadBigTowns(index)
    const deps = { index, store, release, attribution: () => '', ...(towns ? { towns } : {}) }
    return await fn(async (q, params = {}) => {
      const started = performance.now()
      const { body } = await suggest({ q, params: { limit: 5, ...(params.proximity ? { proximity: params.proximity } : {}), ...(params.countries ? { countries: params.countries } : {}), ...(params.types ? { types: params.types } : {}) } }, deps, { ...suggestConfig(), deadlineMs: 10_000 })
      timings?.push({ q, ms: performance.now() - started })
      return body.results.map(r => ({ id: (r as { id?: string }).id, text: r.text, confidence: (r.properties as { confidence?: string } | undefined)?.confidence }))
    })
  }
  finally {
    await store.close()
    await index.drop(release).catch(() => {})
  }
}

/**
 * The rows with each id as this release has it. A row keeps the id its street had when it was drawn; one whose
 * name was corrected since (`Calle Callejón Durango`) has another, and the API leads the old id there.
 */
function withCurrentIds(rows: GoldenRow[], dir: string): GoldenRow[] {
  const file = join(dir, REDIRECTS_FILE)
  if (!existsSync(file))
    return rows
  const redirects = openRedirects(file)
  const current = (id: string): string => id.replace(/^(mhq:[a-z]+:)(\d+)/, (whole, kind: string, key: string) => {
    const successor = redirects.get(key)
    return successor ? `${kind}${successor}` : whole
  })
  try {
    return rows.map(row => ({ ...row, ...row.expectId ? { expectId: current(row.expectId) } : {}, ...row.expectIds ? { expectIds: row.expectIds.map(current) } : {} }))
  }
  finally {
    redirects.close()
  }
}

/** The golden rows of `countries`, and the countries that have none. */
function goldenRows(input: Pick<GoldenGateInput, 'countries' | 'goldenDir' | 'dir'>): { rows: GoldenRow[], countriesWithoutQueries: string[] } {
  const rows = withCurrentIds(input.countries.flatMap(c => goldenRowsFor(c, input.goldenDir)), input.dir)
  return { rows, countriesWithoutQueries: input.countries.filter(c => !rows.some(r => r.country?.toUpperCase() === c)) }
}

/** Scores the golden rows through `search` and judges them. */
async function evaluateGoldenRows(input: GoldenGateInput, rows: GoldenRow[], countriesWithoutQueries: string[], search: ReleaseSearch): Promise<NonNullable<GateReport['golden']>> {
  const run: GoldenSearch = ({ q, proximity, countries, types }) => search(q, { proximity, countries, types })
  const reports = await evaluateGolden(expandRows(rows, input.seed ?? 1), run, { concurrency: input.concurrency })
  return { reports, verdict: judgeGolden(reports, input.thresholds, input.baseline ?? {}, input.tolerance ?? 0.01), countriesWithoutQueries }
}

/**
 * Run the golden queries of `countries` against the release in `dir`: its
 * Tier 1 documents loaded into `index`, its Tier 2 store opened read-only,
 * queried through `suggest` exactly as the API runs it.
 */
export async function goldenGate(input: GoldenGateInput, timings?: Array<{ q: string, ms: number }>): Promise<NonNullable<GateReport['golden']>> {
  const { rows, countriesWithoutQueries } = goldenRows(input)
  if (!rows.length)
    return { reports: [], verdict: { ok: true, reasons: [] }, countriesWithoutQueries }
  return withReleaseSearch(input.index, input.release, input.dir, search => evaluateGoldenRows(input, rows, countriesWithoutQueries, search), timings, input.concurrency)
}

/** The round-trip coverage QA settings for the gate (#43). */
export interface CoverageGateInput {
  /** Where the release is loaded; the golden queries' index when both run. */
  index: StreetIndex
  settings: RoundTripSettings
  /** Earlier builds' figures per country, newest first. */
  history?: Readonly<Record<string, TrendPoint[]>>
  /** The build's figures per state or Land, for a country measured by region. */
  regions?: CoverageQaInput['regions']
}

export interface GateInput {
  dir: string
  manifest: ReleaseManifest
  /** Counts of the last published release; null for the first. */
  previous: { release: string, countries: Record<string, CountryCounts> } | null
  /** The countries the build was asked for. */
  expected: readonly string[]
  counts: CountThresholds
  /** The share of a country's street ids that may lead nowhere before the report warns. */
  maxIdsGone?: number
  golden: Omit<GoldenGateInput, 'dir' | 'release' | 'countries'> | null
  /** Round-trip coverage QA (#43). */
  coverage?: CoverageGateInput | null
  /** Queries asked at once, golden and round trip: the reports are the same for any number, the timings are those under that load. */
  concurrency?: number
  /** Findings of the build's own steps that a reader of the report should see (cities without houses, #305). */
  notes?: string[]
  /** Extra structural problems found elsewhere (id collisions in the build directory). */
  structure?: string[]
  override?: string
  now?: Date
}

/**
 * The countries whose golden queries a release answers: the ones the build was
 * asked for, and any it holds streets or addresses for. Golden rows ask for
 * addresses and streets, and a release lists many countries only because their
 * places come with it (a Luxembourg build carries places across 38 countries);
 * those cannot answer them.
 */
export function goldenCountries(counts: Readonly<Record<string, CountryCounts>>, expected: readonly string[]): string[] {
  const covered = Object.entries(counts).filter(([, c]) => c.addressPoints > 0 || c.streets > 0).map(([code]) => code)
  return [...new Set([...expected.map(c => c.toUpperCase()), ...covered.map(c => c.toUpperCase())])].sort()
}

/** Run every check and decide. */
export async function runGate(input: GateInput): Promise<GateReport> {
  const became = readStreetIdCounts(input.dir)
  // The ids speak for the counts only when both are against the same release.
  const sameBase = !!became && became.previous === input.previous?.release
  const counts = compareCounts(input.manifest.countries, input.previous?.countries ?? null, input.expected, input.counts, sameBase ? became.countries : {})
  const structure = [...await checkStructure(input.dir, input.manifest, input.expected), ...(input.structure ?? [])]
  const failures = [...counts.failures, ...structure]
  const ids = became && { ...became, countries: Object.fromEntries(Object.entries(became.countries).filter(([country]) => input.expected.includes(country))) }
  const warnings = [...counts.warnings, ...(ids ? lostIds(ids.countries, input.maxIdsGone ?? 0.01) : []), ...(input.notes ?? [])]
  let golden: GateReport['golden'] = null
  let coverage: CoverageQaReport | null = null
  const timings: Array<{ q: string, ms: number }> = []
  const countries = goldenCountries(input.manifest.countries, input.expected)
  if ((input.golden || input.coverage) && !structure.length) {
    const release = `gate-${input.manifest.release}`
    const goldenInput: GoldenGateInput | null = input.golden ? { ...input.golden, dir: input.dir, release, countries, concurrency: input.concurrency } : null
    const { rows, countriesWithoutQueries } = goldenInput ? goldenRows(goldenInput) : { rows: [], countriesWithoutQueries: [] }
    const index = input.golden?.index ?? input.coverage!.index
    // One load of the release serves both checks.
    if (rows.length || input.coverage) {
      await withReleaseSearch(index, release, input.dir, async (search) => {
        if (goldenInput && rows.length) {
          const started = performance.now()
          golden = await evaluateGoldenRows(goldenInput, rows, countriesWithoutQueries, search)
          log.info(`[gate] golden queries asked in ${seconds(started)} s`)
        }
        if (input.coverage) {
          const started = performance.now()
          coverage = await runCoverageQa({
            dir: input.dir,
            release: input.manifest.release,
            countries: input.manifest.countries,
            search: (q, country) => search(q, { countries: [country] }),
            settings: input.coverage.settings,
            history: input.coverage.history,
            regions: input.coverage.regions,
            now: input.now,
            concurrency: input.concurrency,
          })
          log.info(`[gate] coverage round trip asked in ${seconds(started)} s`)
        }
      }, timings, input.concurrency)
    }
    if (goldenInput && !golden)
      golden = { reports: [], verdict: { ok: true, reasons: [] }, countriesWithoutQueries }
    const g = golden as GateReport['golden']
    if (g) {
      failures.push(...g.verdict.reasons)
      for (const country of g.countriesWithoutQueries)
        warnings.push(`${countryName(country)} has no golden queries, so its relevance is not checked.`)
    }
    const qa = coverage as CoverageQaReport | null
    if (qa)
      (input.coverage!.settings.failGate ? failures : warnings).push(...qa.flagged)
  }
  else if (input.golden || input.coverage) {
    const skipped = [input.golden ? 'the golden queries' : '', input.coverage ? 'the coverage round trip' : ''].filter(Boolean).join(' and ')
    warnings.push(`${skipped[0]!.toUpperCase()}${skipped.slice(1)} did not run: the release is not structurally sound.`)
  }
  const reason = input.override?.trim()
  return {
    release: input.manifest.release,
    previous: input.previous?.release ?? null,
    at: (input.now ?? new Date()).toISOString(),
    passed: failures.length === 0,
    ...(failures.length && reason ? { override: { reason } } : {}),
    failures,
    warnings,
    counts: counts.checks,
    structure,
    ids,
    golden,
    coverage,
    ...(timings.length ? { latency: summariseLatency((input.golden?.index ?? input.coverage!.index).engine, timings) } : {}),
  }
}

/** Whether `latest.json` may move to the release. */
export function gateAccepts(report: GateReport): boolean {
  return report.passed || !!report.override?.reason
}

/** The report for people: what failed, in plain words, then the details. */
export function renderGateMarkdown(report: GateReport): string {
  const lines: string[] = []
  const verdict = report.passed ? 'passed' : report.override ? 'failed, accepted by override' : 'failed'
  lines.push(`# Release gate: ${report.release} ${verdict}`, '')
  lines.push(`Checked ${report.at}${report.previous ? ` against ${report.previous}` : ', the first release (no counts to compare)'}.`, '')
  if (report.latency)
    lines.push(`Searches: ${report.latency.queries} on ${report.latency.engine}, median ${report.latency.p50Ms} ms, 95th percentile ${report.latency.p95Ms} ms, slowest ${report.latency.maxMs} ms (${report.latency.slowest.map(s => `"${s.q}" ${s.ms} ms`).join(', ')}).`, '')
  if (report.override)
    lines.push(`**Override:** ${report.override.reason}`, '')
  if (report.failures.length) {
    lines.push('## What failed', '')
    for (const f of report.failures) lines.push(`- ${f}`)
    lines.push('')
  }
  if (report.warnings.length) {
    lines.push('## Warnings', '')
    for (const w of report.warnings) lines.push(`- ${w}`)
    lines.push('')
  }
  if (report.counts.length) {
    lines.push('## Counts', '', '| Country | Count | Previous | This release | Change | |', '|---|---|---:|---:|---:|---|')
    for (const c of report.counts)
      lines.push(`| ${countryName(c.country)} | ${METRIC_NAMES[c.metric]} | ${c.previous?.toLocaleString('en') ?? '-'} | ${c.current.toLocaleString('en')} | ${c.change === null ? '-' : percent(c.change)} | ${c.verdict === 'ok' ? '' : c.verdict} |`)
    lines.push('')
  }
  if (report.ids && Object.keys(report.ids.countries).length) {
    lines.push('## Street ids', '', `What became of the street ids of ${report.ids.previous}.`, '', '| Country | Kept | Lead to another street | Lead nowhere | Share lost |', '|---|---:|---:|---:|---:|')
    for (const [country, c] of Object.entries(report.ids.countries).sort(([a], [b]) => a < b ? -1 : 1))
      lines.push(`| ${countryName(country)} | ${c.kept.toLocaleString('en')} | ${c.moved.toLocaleString('en')} | ${c.gone.toLocaleString('en')} | ${percent(c.gone / (c.kept + c.moved + c.gone))} |`)
    lines.push('')
  }
  if (report.golden?.reports.length) {
    lines.push('## Golden queries', '', '| Country | Class | Queries | Recall at 1 | Recall at 5 |', '|---|---|---:|---:|---:|')
    for (const r of report.golden.reports) {
      for (const [cls, s] of Object.entries(r.byClass))
        lines.push(`| ${countryName(r.country)} | ${cls} | ${s!.rows} | ${percent(s!.recallAt1)} | ${percent(s!.recallAt5)} |`)
    }
    const misses = report.golden.reports.flatMap(r => r.failures.slice(0, 5).map(f => `- ${countryName(r.country)}, ${f.class}: "${f.q}" ${f.rank ? `ranked ${f.rank}` : 'not found'}${f.got?.length ? `; first: "${f.got[0]!.text}"${f.got[0]!.id ? ` (${f.got[0]!.id})` : ''}` : f.got ? '; no results' : ''}`))
    if (misses.length)
      lines.push('', 'First misses (gate.json has every miss, with what it expected and the first three results):', '', ...misses)
    lines.push('')
  }
  if (report.coverage?.countries.length) {
    lines.push('## Coverage round trip', '', `${report.coverage.sample.count.toLocaleString('en')} records sampled per country, typed the way people type them; full form, then the variants. The details are in coverage.json.`, '')
    lines.push('| Country | Level | Sampled | Found first | In top five | No postcode | No locality | Abbreviated | Level holds |', '|---|---|---:|---:|---:|---:|---:|---:|---|')
    const rate = (v: { top5: number } | undefined): string => v ? percent(v.top5) : '-'
    for (const c of report.coverage.countries) {
      const v = c.roundTrip.variants
      lines.push(`| ${countryName(c.code)} | ${c.level} | ${c.roundTrip.sampled.toLocaleString('en')} | ${v.full ? percent(v.full.top1) : '-'} | ${rate(v.full)} | ${rate(v.no_postcode)} | ${rate(v.no_locality)} | ${rate(v.abbreviated)} | ${c.roundTrip.levelVerified ? 'yes' : 'no'} |`)
    }
    lines.push('')
  }
  if (report.times?.length) {
    lines.push('## Time to build', '', '| Country | Seconds | Its steps, the longest first |', '|---|---:|---|')
    for (const t of report.times) {
      const steps = Object.entries(t.steps).sort((a, b) => b[1] - a[1]).map(([step, s]) => `${step} ${Math.round(s).toLocaleString('en')}`)
      lines.push(`| ${countryName(t.country)} | ${t.seconds.toLocaleString('en')} | ${steps.join(', ')} |`)
    }
    lines.push('')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

/** Writes `gate.json` and `gate.md` into the release directory. */
export function writeGateReport(dir: string, report: GateReport): string[] {
  if (!existsSync(dir))
    throw new Error(`no release directory at ${dir}`)
  const json = join(dir, GATE_REPORT_FILE)
  const md = join(dir, GATE_MARKDOWN_FILE)
  writeFileSync(json, `${JSON.stringify(report, null, 2)}\n`)
  writeFileSync(md, renderGateMarkdown(report))
  return [GATE_REPORT_FILE, GATE_MARKDOWN_FILE]
}
