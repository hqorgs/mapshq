/**
 * Benchmark B2 (#6): server-side suggest latency under realistic keystroke load
 * across warm, cold, and concurrent-import states.
 *
 * Reuses the open-loop load generator from `app/Search/loadtest.ts` so B2 and
 * M61 (`buddy maps:loadtest`) measure latency the exact same way.
 */

import type { LoadQuery, LoadReport } from '../../Search/loadtest'
import { prefixStreams, runLoad } from '../../Search/loadtest'

export const B2_STATES = ['warm', 'cold', 'importing'] as const
export type B2State = typeof B2_STATES[number]

export const B2_RATES = [20, 50, 100] as const
export type B2Rate = typeof B2_RATES[number]

export const B2_TARGET = {
  rps: 50,
  p50Ms: 20,
  p95Ms: 60,
  maxErrorRate: 0.001,
} as const

export interface B2QueryVariant {
  withProximity: boolean
  withCountries: boolean
}

export interface B2CellConfig {
  instanceType: string
  rps: number
  state: B2State
  durationSec: number
  variant: B2QueryVariant
  tier2Included: boolean
}

export interface B2CellResult {
  config: B2CellConfig
  report: LoadReport
  rssPeakMb: number | null
  cpuPeakPct: number | null
  passedTarget: boolean
  failures: string[]
}

/**
 * Expands sampled addresses into every prefix from 3 characters with ~7%
 * single-character typos, optionally applying or stripping `proximity` and
 * `countries` to match the four B2 query matrix combinations.
 */
export function buildB2Queries(
  addresses: readonly LoadQuery[],
  variant: B2QueryVariant,
  options: { seed?: number, typoRate?: number, defaultProximity?: { lat: number, lng: number }, defaultCountries?: string[] } = {},
): LoadQuery[] {
  const prepared: LoadQuery[] = addresses.map(addr => ({
    q: addr.q,
    ...(variant.withProximity ? { proximity: addr.proximity ?? options.defaultProximity ?? { lat: 48.8566, lng: 2.3522 } } : {}),
    ...(variant.withCountries ? { countries: addr.countries ?? options.defaultCountries ?? ['FR', 'US', 'DE'] } : {}),
  }))
  return prefixStreams(prepared, { seed: options.seed ?? 1, typoRate: options.typoRate ?? 0.07 })
}

/** Evaluates a single B2 cell against the ADR 0001 latency budget (p50 < 20 ms, p95 < 60 ms). */
export function evaluateB2Cell(report: LoadReport): { passed: boolean, failures: string[] } {
  const failures: string[] = []
  if (report.latency.p50 >= B2_TARGET.p50Ms)
    failures.push(`p50 ${report.latency.p50.toFixed(1)} ms >= ${B2_TARGET.p50Ms} ms`)
  if (report.latency.p95 >= B2_TARGET.p95Ms)
    failures.push(`p95 ${report.latency.p95.toFixed(1)} ms >= ${B2_TARGET.p95Ms} ms`)
  if (report.errorRate > B2_TARGET.maxErrorRate)
    failures.push(`error rate ${(report.errorRate * 100).toFixed(2)}% > ${(B2_TARGET.maxErrorRate * 100).toFixed(2)}%`)
  return { passed: failures.length === 0, failures }
}

/** Runs one cell of the B2 latency matrix against a sender (HTTP or in-process). */
export async function runB2Cell(options: {
  config: B2CellConfig
  queries: readonly LoadQuery[]
  send: (query: LoadQuery) => Promise<{ status: number, serverTiming: string | null }>
  sampleSystem?: () => Promise<{ rssMb: number, cpuPct: number } | null>
}): Promise<B2CellResult> {
  let rssPeakMb: number | null = null
  let cpuPeakPct: number | null = null

  const poll = options.sampleSystem
    ? setInterval(async () => {
        const sample = await options.sampleSystem!().catch(() => null)
        if (!sample) return
        rssPeakMb = rssPeakMb === null ? sample.rssMb : Math.max(rssPeakMb, sample.rssMb)
        cpuPeakPct = cpuPeakPct === null ? sample.cpuPct : Math.max(cpuPeakPct, sample.cpuPct)
      }, 1000)
    : null

  try {
    const report = await runLoad({
      queries: options.queries,
      rps: options.config.rps,
      durationSec: options.config.durationSec,
      send: options.send,
    })
    const { passed, failures } = evaluateB2Cell(report)
    return {
      config: options.config,
      report,
      rssPeakMb,
      cpuPeakPct,
      passedTarget: passed,
      failures,
    }
  }
  finally {
    if (poll) clearInterval(poll)
  }
}

/** Formats one or more B2 cells into a Markdown summary table for `docs/benchmarks/b2.md`. */
export function formatB2Markdown(results: readonly B2CellResult[]): string {
  const header = '| Instance | RPS | State | Proximity | Countries | Tier 2 | p50 (ms) | p95 (ms) | p99 (ms) | Errors | Peak RSS (MB) | Verdict |'
  const sep = '|---|---:|---|---|---|---|---:|---:|---:|---:|---:|---|'
  const rows = results.map((r) => {
    const { config, report } = r
    return `| ${config.instanceType} | ${config.rps} | ${config.state} | ${config.variant.withProximity ? 'yes' : 'no'} | ${config.variant.withCountries ? 'yes' : 'no'} | ${config.tier2Included ? 'yes' : 'no'} | ${report.latency.p50.toFixed(1)} | ${report.latency.p95.toFixed(1)} | ${report.latency.p99.toFixed(1)} | ${(report.errorRate * 100).toFixed(2)}% | ${r.rssPeakMb !== null ? r.rssPeakMb.toFixed(0) : 'n/a'} | ${r.passedTarget ? 'PASS' : 'FAIL'} |`
  })
  return [header, sep, ...rows].join('\n')
}
