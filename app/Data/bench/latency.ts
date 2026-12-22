/**
 * Benchmark B2 (#6): suggest latency under typing, per load level, index state
 * and query form, against ADR 0001's budget (p50 < 20 ms, p95 < 60 ms).
 *
 * The load generator and the budget check are `buddy maps:loadtest`'s
 * (`app/Search/loadtest.ts`), so the two measure the same thing. This file is
 * the matrix, the addresses and the report; `latencyTarget.ts` is the engine
 * a cell runs against and puts it in the state the cell names.
 */

import type { LoadQuery, LoadReport } from '../../Search/loadtest'
import type { StreetDocument } from '../../Search/StreetIndex'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { formatAddress } from '../../Search/CountryProfile'
import { budgetFailures, prefixStreams, runLoad } from '../../Search/loadtest'
import { profileFor } from '../../Search/profiles'
import { decodeStreet } from '../../Search/tier2/codec'
import { openStoreFile } from '../../Search/tier2/reader'

export const B2_STATES = ['warm', 'cold', 'importing'] as const
export type B2State = typeof B2_STATES[number]

/** Requests per second the matrix runs at. */
export const B2_RATES = [20, 50, 100] as const

/** Addresses the full run samples. */
export const B2_ADDRESSES = 20_000

export const B2_TARGET = { rps: 50, p50Ms: 20, p95Ms: 60, maxErrorRate: 0.001 } as const

/** Which context a query carries beside its text. */
export interface B2QueryVariant {
  withProximity: boolean
  withCountries: boolean
}

export const B2_VARIANTS: readonly B2QueryVariant[] = [
  { withProximity: false, withCountries: false },
  { withProximity: true, withCountries: false },
  { withProximity: false, withCountries: true },
  { withProximity: true, withCountries: true },
]

/** A sampled address: how it is written, and the context its own form would send. */
export interface B2Address {
  q: string
  country: string
  /** Near the address, to a tenth of a degree: the visitor's town rather than the door. */
  proximity: { lat: number, lng: number }
}

export interface B2CellConfig {
  instanceType: string
  rps: number
  state: B2State
  durationSec: number
  variant: B2QueryVariant
  /** Whether house numbers were read from Tier 2; null when the server measured cannot say. */
  tier2Included: boolean | null
}

/** One reading of the machine while a cell runs. */
export interface B2SystemSample {
  /** Typesense's resident memory. */
  engineRssMb: number
  /** This process's resident memory: the search pipeline and the load generator. */
  pipelineRssMb: number
  /** The whole machine's CPU in use, 0 to 100. */
  cpuPct: number
}

export interface B2CellResult {
  config: B2CellConfig
  report: LoadReport
  /** One reading a second; empty when the server measured is not ours to read. */
  trace: Array<B2SystemSample & { atSec: number }>
  /** Documents imported beside the searches, in the `importing` state. */
  importedDocuments: number | null
  passedTarget: boolean
  failures: string[]
}

/** FNV-1a: an order that is the same on every run and is not the id order. */
function rank(text: string, seed: number): number {
  let h = 0x811C9DC5 ^ seed
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return h >>> 0
}

const tenth = (v: number): number => Math.round(v * 10) / 10

interface Picked { rank: number, doc: Pick<StreetDocument, 'id' | 'country' | 'location'>, street: string, city: string, state: string, postcode: string }

/**
 * `count` addresses from a release's streets, spread over it by a seeded hash,
 * so a country has as many as its share of the streets. Each is written the
 * way its country writes addresses (`formatAddress`), with a house number from
 * the country's Tier 2 store in `dir` where there is one. The documents are
 * streamed and only the picked streets are kept.
 */
export async function sampleB2Addresses(
  documents: AsyncIterable<StreetDocument> | Iterable<StreetDocument>,
  options: { count: number, seed?: number, dir?: string },
): Promise<B2Address[]> {
  const seed = options.seed ?? 1
  const byRank = (a: Picked, b: Picked): number => a.rank - b.rank || (a.doc.id < b.doc.id ? -1 : 1)
  let picked: Picked[] = []
  let worst = Infinity
  for await (const doc of documents) {
    const street = doc.display?.street ?? (doc.display ? '' : doc.name)
    if (doc.kind !== 'street' || !street || !profileFor(doc.country))
      continue
    const r = rank(doc.id, seed)
    if (r > worst)
      continue
    picked.push({
      rank: r,
      doc: { id: doc.id, country: doc.country, location: doc.location },
      street,
      city: doc.display?.locality ?? doc.locality[0] ?? '',
      state: doc.display?.region ?? '',
      postcode: doc.display?.postcode ?? '',
    })
    if (picked.length >= options.count * 2) {
      picked = picked.sort(byRank).slice(0, options.count)
      worst = picked.at(-1)!.rank
    }
  }
  picked = picked.sort(byRank).slice(0, options.count)

  const stores = new Map<string, ReturnType<typeof openStoreFile> | null>()
  const storeFor = (country: string): ReturnType<typeof openStoreFile> | null => {
    if (!stores.has(country)) {
      const file = options.dir ? join(options.dir, `addr-${country.toLowerCase()}.sqlite`) : ''
      stores.set(country, file && existsSync(file) ? openStoreFile(file) : null)
    }
    return stores.get(country)!
  }
  try {
    return picked.map((entry) => {
      const { doc, street, city, state, postcode } = entry
      const store = storeFor(doc.country)
      const hit = store?.street.get(BigInt(doc.id)) as { hn: Uint8Array } | null | undefined
      const numbers = hit ? decodeStreet(hit.hn, store!.sources).entries.filter(e => e.isAddress && !e.range && e.houseNumber) : []
      const number = numbers.length ? numbers[entry.rank % numbers.length]!.houseNumber! : ''
      return {
        q: formatAddress({ number, street, postcode, city, state }, profileFor(doc.country)!),
        country: doc.country,
        proximity: { lat: tenth(doc.location.lat), lng: tenth(doc.location.lng) },
      }
    })
  }
  finally {
    for (const store of stores.values()) store?.close()
  }
}

/**
 * The typing a cell replays: every prefix from three characters of enough
 * addresses to fill it, about 7% of them with one typo. `from` is where in the
 * addresses to start, so that cells type different ones: Typesense keeps
 * answers, and a cell repeating the last one's typing would measure that.
 */
export function buildB2Queries(
  addresses: readonly B2Address[],
  variant: B2QueryVariant,
  options: { requests?: number, from?: number, seed?: number, typoRate?: number } = {},
): { queries: LoadQuery[], addresses: number } {
  const wanted = options.requests ?? Infinity
  const typed: LoadQuery[] = []
  let prefixes = 0
  while (typed.length < addresses.length && prefixes < wanted) {
    const address = addresses[((options.from ?? 0) + typed.length) % addresses.length]!
    typed.push({
      q: address.q,
      ...(variant.withProximity ? { proximity: address.proximity } : {}),
      ...(variant.withCountries ? { countries: [address.country] } : {}),
    })
    prefixes += prefixStreams([{ q: address.q }], { typoRate: 0 }).length
  }
  // Together, so that the share with a typo is right over all of them.
  const queries = prefixStreams(typed, { seed: options.seed ?? 1, typoRate: options.typoRate ?? 0.07 })
  return { queries, addresses: typed.length }
}

/** Why a cell misses the budget; none when it holds. Judged on the time spent in search, as `maps:loadtest` is. */
export function evaluateB2Cell(report: LoadReport): { passed: boolean, failures: string[] } {
  const failures = budgetFailures(report, { p50: B2_TARGET.p50Ms, p95: B2_TARGET.p95Ms, errorRate: B2_TARGET.maxErrorRate })
  return { passed: failures.length === 0, failures }
}

/** Runs one cell. The target is already in the state `config` names. */
export async function runB2Cell(options: {
  config: B2CellConfig
  queries: readonly LoadQuery[]
  send: (query: LoadQuery) => Promise<{ status: number, serverTiming: string | null }>
  sampleSystem?: () => Promise<B2SystemSample>
  sampleEveryMs?: number
}): Promise<B2CellResult> {
  const trace: B2CellResult['trace'] = []
  const started = performance.now()
  let reading: Promise<void> | null = null
  const read = (): void => {
    // A reading that is late is one point fewer, never two at once.
    reading ??= options.sampleSystem!()
      .then((sample) => { trace.push({ atSec: Math.round((performance.now() - started) / 100) / 10, ...sample }) })
      .catch(() => {})
      .finally(() => { reading = null })
  }
  const poll = options.sampleSystem ? setInterval(read, options.sampleEveryMs ?? 1000) : null
  try {
    const report = await runLoad({ queries: options.queries, rps: options.config.rps, durationSec: options.config.durationSec, send: options.send })
    const { passed, failures } = evaluateB2Cell(report)
    return { config: options.config, report, trace, importedDocuments: null, passedTarget: passed, failures }
  }
  finally {
    if (poll) clearInterval(poll)
    await reading
  }
}

const yesNo = (v: boolean | null): string => v === null ? 'unknown' : v ? 'yes' : 'no'
const peak = (cell: B2CellResult, of: (s: B2SystemSample) => number): string => cell.trace.length ? Math.max(...cell.trace.map(of)).toFixed(0) : 'n/a'

/** A trace drawn as one row of bars, at most 60 wide, each the highest of its stretch. */
function spark(values: readonly number[], max: number): string {
  const bars = '▁▂▃▄▅▆▇█'
  const width = Math.min(60, values.length)
  return Array.from({ length: width }, (_, i) => {
    const stretch = values.slice(Math.floor(i * values.length / width), Math.floor((i + 1) * values.length / width))
    return bars[Math.min(7, Math.max(0, Math.floor(Math.max(...stretch) / max * 8)))]
  }).join('')
}

function cellName({ config }: B2CellResult): string {
  const context = [config.variant.withProximity ? 'proximity' : '', config.variant.withCountries ? 'countries' : ''].filter(Boolean).join(' and ') || 'text only'
  return `${config.instanceType}, ${config.rps} requests a second, ${config.state}, ${context}`
}

/** The report: a row a cell, then each cell's histogram and its CPU and memory over time. */
export function formatB2Markdown(results: readonly B2CellResult[], about: readonly string[] = []): string {
  const lines = [
    ...about.map(line => `- ${line}`),
    ...(about.length ? [''] : []),
    '| Instance | RPS | State | Proximity | Countries | Tier 2 | p50 (ms) | p95 (ms) | p99 (ms) | Errors | Peak CPU (%) | Peak engine RSS (MB) | Verdict |',
    '|---|---:|---|---|---|---|---:|---:|---:|---:|---:|---:|---|',
    ...results.map((r) => {
      const { config, report } = r
      const latency = report.server ?? report.latency
      return `| ${[config.instanceType, config.rps, config.state, yesNo(config.variant.withProximity), yesNo(config.variant.withCountries), yesNo(config.tier2Included), latency.p50.toFixed(1), latency.p95.toFixed(1), latency.p99.toFixed(1), `${(report.errorRate * 100).toFixed(2)}%`, peak(r, s => s.cpuPct), peak(r, s => s.engineRssMb), r.passedTarget ? 'PASS' : 'FAIL'].join(' | ')} |`
    }),
  ]
  for (const r of results) {
    lines.push('', `## ${cellName(r)}`, '')
    if (r.importedDocuments !== null)
      lines.push(`${r.importedDocuments.toLocaleString('en-US')} documents were imported beside the searches.`, '')
    lines.push('| Time in search | Requests |', '|---|---:|')
    let from = 0
    for (const band of r.report.histogram) {
      lines.push(`| ${band.leMs === null ? `over ${from} ms` : `${from} to ${band.leMs} ms`} | ${band.count} |`)
      from = band.leMs ?? from
    }
    if (r.trace.length) {
      const memory = r.trace.map(s => s.engineRssMb)
      lines.push('', '```text', `CPU, 0 to 100%         ${spark(r.trace.map(s => s.cpuPct), 100)}`, `Engine memory, 0 to ${Math.ceil(Math.max(...memory))} MB ${spark(memory, Math.max(...memory, 1))}`, '```')
    }
    for (const failure of r.failures)
      lines.push('', `Over budget: ${failure}`)
  }
  return lines.join('\n')
}
