/**
 * The release gate (#40): what a release must pass before `latest.json`
 * moves to it. It runs on the builder after the release is assembled and
 * its manifest written (#39), and checks three things:
 *
 * - **counts**: per country and count (`config.mapshq.gate.metrics`), the
 *   change from the last published release. A drop of more than
 *   `gate.maxDrop` fails; a rise of more than `gate.warnRise` is a warning.
 *   A country the build was asked for that has no data fails.
 * - **structure**: the manifest is valid for this code (versions included),
 *   every file it lists is present with its sha256, each country has its
 *   streets shard and Tier 2 store, and no street id names two streets.
 * - **relevance**: the golden queries of every country in the release, run
 *   through the real suggest pipeline against the release itself (its
 *   Tier 1 documents loaded into an index on the builder, its Tier 2 files
 *   opened read-only), judged by `config.mapshq.golden` like `maps:golden`.
 *
 * A failing release can still be accepted with `override`, which needs a
 * reason; the reason is kept in the report, on the build, and in
 * `latest.json`.
 */

import type { GoldenReport, GoldenThresholds, GoldenVerdict } from '../Search/golden'
import type { StreetIndex } from '../Search/StreetIndex'
import type { CountryCounts, ReleaseManifest } from './Manifest'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AddressStore } from '../Search/AddressStore'
import { evaluateGolden, expandRows, judgeGolden } from '../Search/golden'
import { goldenRowsFor } from '../Search/goldenSearch'
import { loadRelease } from '../Search/release'
import { suggestConfig } from '../Search/runtime'
import { suggest } from '../Search/suggest'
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
 * countries the build was asked for: one of them with no counts fails, while
 * a country the previous release had and this build did not cover is not
 * compared (a partial build is not a regression).
 */
export function compareCounts(current: Record<string, CountryCounts>, previous: Record<string, CountryCounts> | null, expected: readonly string[], thresholds: CountThresholds): { checks: CountCheck[], failures: string[], warnings: string[] } {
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
    for (const metric of thresholds.metrics) {
      const now = Number(current[country]![metric] ?? 0)
      const then = before ? Number(before[metric] ?? 0) : null
      const change = then ? (now - then) / then : null
      let verdict: CountCheck['verdict'] = 'ok'
      if (change !== null && change < -thresholds.maxDrop) {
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
}

/**
 * Run the golden queries of `countries` against the release in `dir`: its
 * Tier 1 documents loaded into `index`, its Tier 2 store opened read-only,
 * queried through `suggest` exactly as the API runs it.
 */
export async function goldenGate(input: GoldenGateInput): Promise<NonNullable<GateReport['golden']>> {
  const clean = input.countries.flatMap(c => goldenRowsFor(c, input.goldenDir))
  const countriesWithoutQueries = input.countries.filter(c => !clean.some(r => r.country?.toUpperCase() === c))
  if (!clean.length)
    return { reports: [], verdict: { ok: true, reasons: [] }, countriesWithoutQueries }
  await loadRelease(input.index, input.release, input.dir)
  const store = await AddressStore.open({ path: input.dir, workers: 1, timeoutMs: 2_000 })
  try {
    const deps = { index: input.index, store, release: input.release, attribution: () => '' }
    const reports = await evaluateGolden(expandRows(clean, input.seed ?? 1), async ({ q, proximity, countries, types }) => {
      const { body } = await suggest({ q, params: { limit: 5, ...(proximity ? { proximity } : {}), ...(countries ? { countries } : {}), ...(types ? { types } : {}) } }, deps, { ...suggestConfig(), deadlineMs: 10_000 })
      return body.results.map(r => ({ id: (r as { id?: string }).id, text: r.text }))
    })
    return { reports, verdict: judgeGolden(reports, input.thresholds, input.baseline ?? {}, input.tolerance ?? 0.01), countriesWithoutQueries }
  }
  finally {
    await store.close()
    await input.index.drop(input.release).catch(() => {})
  }
}

export interface GateInput {
  dir: string
  manifest: ReleaseManifest
  /** Counts of the last published release; null for the first. */
  previous: { release: string, countries: Record<string, CountryCounts> } | null
  /** The countries the build was asked for. */
  expected: readonly string[]
  counts: CountThresholds
  golden: Omit<GoldenGateInput, 'dir' | 'release' | 'countries'> | null
  /** Extra structural problems found elsewhere (id collisions in the build directory). */
  structure?: string[]
  override?: string
  now?: Date
}

/** Run every check and decide. */
export async function runGate(input: GateInput): Promise<GateReport> {
  const counts = compareCounts(input.manifest.countries, input.previous?.countries ?? null, input.expected, input.counts)
  const structure = [...await checkStructure(input.dir, input.manifest, input.expected), ...(input.structure ?? [])]
  const failures = [...counts.failures, ...structure]
  const warnings = [...counts.warnings]
  let golden: GateReport['golden'] = null
  if (input.golden && !structure.length) {
    golden = await goldenGate({ ...input.golden, dir: input.dir, release: `gate-${input.manifest.release}`, countries: Object.keys(input.manifest.countries).sort() })
    failures.push(...golden.verdict.reasons)
    for (const country of golden.countriesWithoutQueries)
      warnings.push(`${countryName(country)} has no golden queries, so its relevance is not checked.`)
  }
  else if (input.golden) {
    warnings.push('The golden queries did not run: the release is not structurally sound.')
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
    golden,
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
  if (report.golden?.reports.length) {
    lines.push('## Golden queries', '', '| Country | Class | Queries | Recall at 1 | Recall at 5 |', '|---|---|---:|---:|---:|')
    for (const r of report.golden.reports) {
      for (const [cls, s] of Object.entries(r.byClass))
        lines.push(`| ${countryName(r.country)} | ${cls} | ${s!.rows} | ${percent(s!.recallAt1)} | ${percent(s!.recallAt5)} |`)
    }
    const misses = report.golden.reports.flatMap(r => r.failures.slice(0, 5).map(f => `- ${countryName(r.country)}, ${f.class}: "${f.q}" ${f.rank ? `ranked ${f.rank}` : 'not found'}`))
    if (misses.length)
      lines.push('', 'First misses:', '', ...misses)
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
