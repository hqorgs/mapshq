/**
 * Load testing the suggest endpoint (#61): what people type, replayed at a
 * fixed rate, measured against the latency budget (p50 < 20 ms, p95 < 60 ms).
 *
 * - `prefixStreams` turns full addresses into what a typeahead sends: every
 *   prefix from three characters, with a share of them carrying one typo.
 * - `runLoad` is open-loop: requests start on a fixed schedule whatever the
 *   previous ones are doing, so a slow server shows up as latency, not as a
 *   quietly lower request rate.
 * - `summarize` reports percentiles, the error rate and, from `Server-Timing`,
 *   where the time went per pipeline stage.
 */

import { typoVariant } from './golden'

export interface LoadQuery { q: string, proximity?: { lat: number, lng: number }, countries?: string[] }

export interface LoadSample {
  ms: number
  status: number
  /** Stage durations parsed from `Server-Timing`. */
  stages: Record<string, number>
  /** Whether the result cache (#60) answered, from `Server-Timing: cache;desc=hit|miss`; absent when it was off. */
  cache?: 'hit' | 'miss'
  /** When it was sent, since the run began. */
  atMs?: number
  /** Why it failed: the error's code, or what stopped the request. */
  reason?: string
}

export interface Percentiles { p50: number, p95: number, p99: number }

export interface LoadReport {
  requests: number
  rps: { target: number, achieved: number }
  /** Round trip as the load generator saw it: the network to the API included. */
  latency: Percentiles
  /**
   * Time spent in the API: the sum of each answered request's `Server-Timing`
   * stages, the latency ADR 0001's budget is set for. `null` when the API sent
   * none. A run from afar (the nightly from CI) adds the network to `latency`,
   * so the budget is judged on this whenever it is there.
   */
  server: Percentiles | null
  errorRate: number
  /**
   * Share of requests the rate limiter refused (429). Refusals answer in no
   * time and never reach search, so a run with many measures the limiter, not
   * the pipeline: `budgetFailures` fails it.
   */
  refusedRate: number
  stages: Record<string, Percentiles>
  /**
   * Result cache answers (#60). A replay repeats prefixes, as real traffic does,
   * so with the cache on most requests are hits; run the server with
   * `MAPS_RESULT_CACHE_ENTRIES=0` to measure the pipeline alone.
   */
  cache: { hits: number, misses: number, hitRate: number }
  /** What failed, the most frequent first, and when in the run; absent when nothing did. */
  failed?: LoadFailure[]
  /** Set when the run ended early (`stopAfterErrors`): the requests it would have sent. */
  stoppedOf?: number
  /** Answered requests per band of the budgeted time (`server`, else `latency`), up to and including `leMs`; the last band has no end. */
  histogram: LatencyBand[]
}

/** Requests that failed the same way: `503 search_unavailable`, or `no answer (ConnectionRefused)`. */
export interface LoadFailure { what: string, count: number, fromMs: number, toMs: number }

export interface LatencyBand { leMs: number | null, count: number }

/** Upper ends of the histogram's bands, in milliseconds: the budget's 20 and 60 are two of them. */
export const HISTOGRAM_BOUNDS_MS = [5, 10, 20, 40, 60, 100, 200, 500] as const

function histogram(values: readonly number[]): LatencyBand[] {
  const bands: LatencyBand[] = [...HISTOGRAM_BOUNDS_MS.map(leMs => ({ leMs, count: 0 })), { leMs: null, count: 0 }]
  for (const ms of values) bands.find(b => b.leMs === null || ms <= b.leMs)!.count++
  return bands
}

/**
 * The context a form sends with the typing: none, a country filter, a
 * proximity (the visitor's area) or both. Golden rows rarely name one, so a
 * replay of them alone never ran the proximity ranking; rows that name
 * neither are spread evenly over the four, in turn. A proximity is a point
 * inside the row's country (`bboxes`, west, south, east, north), a different
 * one each time; a country with no bbox gets none. Deterministic, so two runs
 * send the same traffic.
 */
export function withContexts(rows: ReadonlyArray<LoadQuery & { country: string }>, bboxes: Readonly<Record<string, readonly [number, number, number, number]>>): LoadQuery[] {
  let n = 0
  return rows.map(({ country, ...query }) => {
    if (query.proximity || query.countries)
      return query
    const kind = n++ % 4
    const out: LoadQuery = { ...query }
    if (kind === 1 || kind === 3)
      out.countries = [country]
    const bbox = bboxes[country]
    if ((kind === 2 || kind === 3) && bbox) {
      // Within the middle half of the box, where the people are more often than at its edges.
      const [west, south, east, north] = bbox
      const fx = 0.25 + 0.5 * fraction(n * 2)
      const fy = 0.25 + 0.5 * fraction(n * 2 + 1)
      out.proximity = { lat: round4(south + (north - south) * fy), lng: round4(west + (east - west) * fx) }
    }
    return out
  })
}

/** A spread of values in [0, 1) for `i`, the same on every run (the golden ratio sequence). */
function fraction(i: number): number {
  return (i * 0.6180339887498949) % 1
}

function round4(v: number): number {
  return Math.round(v * 10_000) / 10_000
}

/** `28th`, as the numbered streets of North America are named. */
function ordinal(n: number): string {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'
  return `${n}${suffix}`
}

/**
 * `rows` with a numbered street after every `every`-th one (`1201 28th st`).
 * The golden rows have none, so a replay of them never typed "28th s": a word
 * thousands of streets share and one letter, the costliest thing people type
 * (#230). Spread out, so a short run meets them too. Deterministic: from the
 * `start`-th of them.
 */
export function withNumberedStreets<T extends { q: string, country: string }>(rows: readonly T[], every = 10, start = 0): Array<T | { q: string, country: string }> {
  let n = start
  return rows.flatMap((row, i) => {
    if (i % every !== 0)
      return [row]
    const street = ordinal(1 + (n * 37) % 99)
    const q = `${100 + (n * 211) % 4900} ${street} ${['st', 'ave'][n++ % 2]}`
    return [row, { q, country: 'US' }]
  })
}

/**
 * `rows` in an order of their own for each `seed`, the same on every run with
 * it. The golden files come one country after another, and a run of 6,000
 * searches types some 250 addresses: without this only the first few countries.
 */
export function mixed<T extends { q: string, country: string }>(rows: readonly T[], seed: number): T[] {
  return rows.map(row => ({ row, at: Bun.hash(`${seed} ${row.country} ${row.q}`) }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .map(({ row }) => row)
}

/** Searches a second of one person typing. */
const KEYS_A_SECOND = 5

/** How many people type at once at a rate of searches: one alone never types 50 a second. */
export const typistsAt = (rps: number): number => Math.max(1, Math.round(rps / KEYS_A_SECOND))

/**
 * Every prefix of each address from three characters; `typoRate` of them carry
 * one typo. With `typists`, that many type side by side, each an address after
 * another: one after another, the four slow searches of a single `rue de` come
 * within 80 ms and everything behind them waits (#343).
 */
export function prefixStreams(addresses: readonly LoadQuery[], options: { typoRate?: number, seed?: number, minLength?: number, typists?: number } = {}): LoadQuery[] {
  const typoRate = options.typoRate ?? 0.07
  const seed = options.seed ?? 1
  const min = options.minLength ?? 3
  const streams: LoadQuery[][] = []
  let n = 0
  for (const a of addresses) {
    const own: LoadQuery[] = []
    streams.push(own)
    for (let len = min; len <= a.q.length; len++) {
      const prefix = a.q.slice(0, len)
      if (prefix.endsWith(' '))
        continue
      n++
      // A deterministic share, spread evenly: every round(1/rate)-th query.
      const typo = typoRate > 0 && n % Math.max(1, Math.round(1 / typoRate)) === 0 ? typoVariant(prefix, seed * 7919 + n) : null
      own.push({ ...a, q: typo ?? prefix })
    }
  }
  const typists = options.typists ?? 1
  if (typists <= 1)
    return streams.flat()
  const out: LoadQuery[] = []
  const typing = streams.splice(0, typists)
  while (typing.length) {
    for (let i = 0; i < typing.length;) {
      const next = typing[i]!.shift()
      if (next) {
        out.push(next)
        i++
      }
      else {
        // Done with that one: the next address, or the last of the typists go on.
        typing.splice(i, 1, ...streams.splice(0, 1))
      }
    }
  }
  return out
}

/** `Server-Timing: parse;dur=1.2, tier1;dur=5.0` as `{ parse: 1.2, tier1: 5 }`. */
export function parseServerTiming(header: string | null): Record<string, number> {
  const out: Record<string, number> = {}
  for (const part of (header ?? '').split(',')) {
    const [name, ...params] = part.trim().split(';')
    const dur = params.map(p => p.trim()).find(p => p.startsWith('dur='))
    if (name && dur) {
      const v = Number(dur.slice(4))
      if (Number.isFinite(v)) out[name] = v
    }
  }
  return out
}

/** What a failed answer says of itself: its problem code and detail, or that it is no answer of the API's (a proxy's page). */
export function failureReason(body: string): string {
  try {
    const { code, detail } = JSON.parse(body) as { code?: unknown, detail?: unknown }
    if (typeof code === 'string')
      return typeof detail === 'string' ? `${code}: ${detail.slice(0, 120)}` : code
  }
  catch {}
  return 'not from the API'
}

/** `hit` or `miss` from the `cache` entry of `Server-Timing`; undefined when there is none. */
export function parseCacheOutcome(header: string | null): 'hit' | 'miss' | undefined {
  for (const part of (header ?? '').split(',')) {
    const [name, ...params] = part.trim().split(';')
    if (name !== 'cache')
      continue
    const desc = params.map(p => p.trim()).find(p => p.startsWith('desc='))?.slice(5).replace(/^"|"$/g, '')
    if (desc === 'hit' || desc === 'miss')
      return desc
  }
  return undefined
}

function percentile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return 0
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]!
}

function percentiles(values: number[]): Percentiles {
  const s = [...values].sort((a, b) => a - b)
  return { p50: percentile(s, 0.5), p95: percentile(s, 0.95), p99: percentile(s, 0.99) }
}

/** The share of requests that may fail in a run that passes. */
const ERROR_BUDGET = 0.001

/** No answer, or a 5xx. */
const isError = (status: number): boolean => status === 0 || status >= 500

function failuresOf(samples: readonly LoadSample[]): LoadFailure[] {
  const byKind = new Map<string, LoadFailure>()
  for (const { status, reason, atMs = 0 } of samples.filter(s => isError(s.status))) {
    const what = status === 0 ? `no answer${reason ? ` (${reason})` : ''}` : `${status}${reason ? ` ${reason}` : ''}`
    const same = byKind.get(what)
    if (same) Object.assign(same, { count: same.count + 1, fromMs: Math.min(same.fromMs, atMs), toMs: Math.max(same.toMs, atMs) })
    else byKind.set(what, { what, count: 1, fromMs: atMs, toMs: atMs })
  }
  return [...byKind.values()].sort((a, b) => b.count - a.count)
}

export function summarize(samples: readonly LoadSample[], targetRps: number, elapsedMs: number): LoadReport {
  const stageNames = [...new Set(samples.flatMap(s => Object.keys(s.stages)))]
  const hits = samples.filter(s => s.cache === 'hit').length
  const misses = samples.filter(s => s.cache === 'miss').length
  // Answers that went through search: refusals and failures say nothing of its time.
  const timed = samples.filter(s => s.status >= 200 && s.status < 400 && Object.keys(s.stages).length)
  const failed = failuresOf(samples)
  const serverMs = timed.map(s => Object.values(s.stages).reduce((a, b) => a + b, 0))
  return {
    requests: samples.length,
    rps: { target: targetRps, achieved: elapsedMs > 0 ? samples.length / (elapsedMs / 1000) : 0 },
    latency: percentiles(samples.map(s => s.ms)),
    server: timed.length ? percentiles(serverMs) : null,
    errorRate: samples.length ? samples.filter(s => isError(s.status)).length / samples.length : 0,
    ...(failed.length ? { failed } : {}),
    refusedRate: samples.length ? samples.filter(s => s.status === 429).length / samples.length : 0,
    stages: Object.fromEntries(stageNames.map(name => [name, percentiles(samples.filter(s => name in s.stages).map(s => s.stages[name]!))])),
    cache: { hits, misses, hitRate: hits + misses ? hits / (hits + misses) : 0 },
    histogram: histogram(timed.length ? serverMs : samples.filter(s => s.status >= 200 && s.status < 400).map(s => s.ms)),
  }
}

export interface RunOptions {
  queries: readonly LoadQuery[]
  rps: number
  durationSec: number
  /** Sends one query and answers status and the `Server-Timing` header; status 0 for a network failure. */
  send: (query: LoadQuery) => Promise<{ status: number, serverTiming: string | null, reason?: string }>
  /**
   * Send no more once this many requests have failed (no answer, or a 5xx).
   * A server that refuses searches refuses its visitors' too, so a run against
   * one people use ends as soon as its verdict is certain (#262).
   */
  stopAfterErrors?: number
  /**
   * The server searches in this process, so work of one request keeps the next
   * from starting. How long each started after it was due is then part of its
   * time, as the stage `wait`: over HTTP the server's own queue would show it.
   */
  inProcess?: boolean
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/** The errors a run of this length may have and still pass; one more settles it. */
export function errorsAllowed(rps: number, durationSec: number, errorRate = ERROR_BUDGET): number {
  return Math.floor(Math.max(1, Math.round(rps * durationSec)) * errorRate)
}

/** Open-loop run: one request every `1000 / rps` ms for `durationSec`, cycling through `queries`. */
export async function runLoad(options: RunOptions): Promise<LoadReport> {
  const now = options.now ?? (() => performance.now())
  const sleep = options.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  if (!options.queries.length) throw new Error('no queries to replay')
  const total = Math.max(1, Math.round(options.rps * options.durationSec))
  const interval = 1000 / options.rps
  const start = now()
  const inFlight: Array<Promise<LoadSample>> = []
  let errors = 0
  const stop = (): boolean => options.stopAfterErrors !== undefined && errors >= options.stopAfterErrors
  for (let i = 0; i < total; i++) {
    const due = start + i * interval
    const wait = due - now()
    if (wait > 0) await sleep(wait)
    if (stop()) break
    const query = options.queries[i % options.queries.length]!
    const sent = now()
    const late: Record<string, number> = options.inProcess ? { wait: Math.max(0, sent - due) } : {}
    inFlight.push(options.send(query).then(
      (r) => {
        const cache = parseCacheOutcome(r.serverTiming)
        if (isError(r.status)) errors++
        return { ms: now() - sent, atMs: sent - start, status: r.status, stages: { ...parseServerTiming(r.serverTiming), ...late }, ...(cache ? { cache } : {}), ...(r.reason ? { reason: r.reason } : {}) }
      },
      (error) => {
        errors++
        const { code, name } = (error ?? {}) as { code?: unknown, name?: unknown }
        return { ms: now() - sent, atMs: sent - start, status: 0, stages: {}, reason: String(code ?? name ?? error) }
      },
    ))
  }
  const samples = await Promise.all(inFlight)
  const report = summarize(samples, options.rps, now() - start)
  return samples.length < total ? { ...report, stoppedOf: total } : report
}

/** One answered search of a run, and the time it took in the API. */
export interface TimedQuery { query: LoadQuery, ms: number }

/** A query as the `queries` input of `load.yml` takes it, to ask for it again: `fr@48.86,2.35:rue de`. */
export function askAgain({ q, proximity, countries }: LoadQuery): string {
  return `${countries?.length === 1 ? countries[0]!.toLowerCase() : ''}${proximity ? `@${proximity.lat},${proximity.lng}` : ''}:${q}`
}

/**
 * The searches that took longest, the slowest first: what to look at when a
 * run misses its budget. Each text once, for a replay repeats them.
 */
export function slowest(timed: readonly TimedQuery[], count: number): TimedQuery[] {
  const texts = new Set<string>()
  return [...timed].sort((a, b) => b.ms - a.ms)
    .filter(({ query }) => !texts.has(query.q) && !!texts.add(query.q))
    .slice(0, count)
}

/** Reasons the run misses the budget; empty when it holds. */
export function budgetFailures(report: LoadReport, budget: { p50: number, p95: number, errorRate?: number, refusedRate?: number }): string[] {
  const out: string[] = []
  const latency = report.server ?? report.latency
  const label = report.server ? 'server ' : ''
  if (latency.p50 >= budget.p50) out.push(`${label}p50 ${latency.p50.toFixed(1)} ms >= ${budget.p50} ms`)
  if (latency.p95 >= budget.p95) out.push(`${label}p95 ${latency.p95.toFixed(1)} ms >= ${budget.p95} ms`)
  const errors = budget.errorRate ?? ERROR_BUDGET
  if (report.errorRate > errors) out.push(`error rate ${(report.errorRate * 100).toFixed(2)}% > ${(errors * 100).toFixed(2)}%`)
  if (report.stoppedOf)
    out.push(`stopped after ${report.requests} of ${report.stoppedOf} requests: it had already failed too often to pass, and visitors search on the same engine`)
  const refused = budget.refusedRate ?? 0.01
  if (report.refusedRate > refused)
    out.push(`${(report.refusedRate * 100).toFixed(2)}% refused by the rate limiter (> ${(refused * 100).toFixed(2)}%): the key's limit is under the load, so the run measured the limiter; use a key from \`buddy maps:internal-key\``)
  return out
}
