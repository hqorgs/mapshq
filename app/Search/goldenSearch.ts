/**
 * Golden queries on disk, and the two ways to run them (#59): through the
 * pipeline in this process, or against a running API. `buddy maps:golden`,
 * `buddy maps:loadtest` and the coverage pages' example queries (#128) share
 * these, so a query the page calls working is the same check the suite makes.
 */
import type { GoldenHit, GoldenRow, GoldenSearch } from './golden'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { suggest } from './suggest'
import { suggestConfig, suggestDeps } from './runtime'

/**
 * `<cc>.jsonl` per country, sampled from real releases, plus `sample.jsonl`:
 * hand-written rows whose ids belong to the unit tests' in-memory fixture,
 * which only the unit tests read (`tests/unit/search/golden.test.ts`).
 */
export const GOLDEN_DIR = 'tests/golden'
/** Per-country recall the suite must not fall below (`judgeGolden`'s baseline). */
export const GOLDEN_BASELINE = join(GOLDEN_DIR, 'baseline.json')

export function readGoldenFile(file: string): GoldenRow[] {
  return readFileSync(file, 'utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l) as GoldenRow)
}

/**
 * The clean rows for `country` from its `<cc>.jsonl`, pinned rows first: what
 * the release gate, the publish canary and the coverage examples check a real
 * release against. Never `sample.jsonl`, whose fixture ids no real release has:
 * the gate failed Germany on them at 50% recall.
 */
export function goldenRowsFor(country: string, dir: string = config.mapshq.golden?.dir ?? GOLDEN_DIR): GoldenRow[] {
  if (!existsSync(dir))
    return []
  const code = country.toUpperCase()
  const rows = readdirSync(dir)
    .filter(f => /^[a-z]{2}\.jsonl$/.test(f))
    .sort()
    .flatMap(f => readGoldenFile(join(dir, f)))
    .filter(r => r.class === 'clean' && r.country?.toUpperCase() === code)
  const seen = new Set<string>()
  return rows
    .filter(r => !seen.has(r.q) && seen.add(r.q))
    .sort((a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false))
}

/** Search through the pipeline in this process. */
export async function localSearch(): Promise<GoldenSearch> {
  const deps = await suggestDeps()
  const cfg = suggestConfig()
  return async ({ q, proximity, countries, types }) => {
    const { body } = await suggest({ q, params: { limit: 5, ...(proximity ? { proximity } : {}), ...(countries ? { countries } : {}), ...(types ? { types } : {}) } }, deps, cfg)
    return body.results.map(r => ({ id: (r as { id?: string }).id, text: r.text }) as GoldenHit)
  }
}

export interface HttpSearchOptions {
  /** `X-MapsHQ-Key`: an internal key, since a run is thousands of requests. */
  key?: string
  /** Tries per request, the first included, while the API is too busy to answer. Default 4. */
  attempts?: number
  /** Told of each answer that says the API could not be reached, with its status. */
  onUnreachable?: (status: number) => void
  /** Told of each question the API could only answer in part, on every try: such an answer says nothing about relevance. */
  onDegraded?: (q: string) => void
  /** For tests. */
  fetch?: (url: URL, init: { headers: Record<string, string> }) => Promise<Response>
  sleep?: (ms: number) => Promise<void>
}

/** The longest a busy API is waited for: past this the refusal is a quota, not a moment. */
const MAX_WAIT_MS = 10_000

/** A gateway's answer when the API behind it does not: Cloudflare's 520 to 524, and 502 and 504. */
const UNREACHABLE = new Set([502, 504, 520, 521, 522, 523, 524])
/** How long it is given to come back, try by try: a gateway restart took 10 s (#262). */
const UNREACHABLE_WAITS_MS = [2_000, 4_000, 8_000, 16_000]

type Ask = (url: URL) => Promise<Response>

/**
 * Asks a running API. A 429 or 503 that asks for a short wait is
 * tried again: relevance is what the answers say, and how many are refused
 * under load is the load test's to judge. An API that cannot be reached gets
 * half a minute, so a restart does not end a run of an hour.
 */
function asker(options: HttpSearchOptions): Ask {
  const send = options.fetch ?? ((url, init) => fetch(url, init))
  const sleep = options.sleep ?? (ms => Bun.sleep(ms))
  const headers: Record<string, string> = options.key ? { 'X-MapsHQ-Key': options.key } : {}
  return async (url) => {
    let res = await send(url, { headers })
    for (const wait of UNREACHABLE_WAITS_MS) {
      if (!UNREACHABLE.has(res.status)) break
      options.onUnreachable?.(res.status)
      await res.body?.cancel()
      await sleep(wait)
      res = await send(url, { headers })
    }
    for (let attempt = 1; (res.status === 429 || res.status === 503) && attempt < (options.attempts ?? 4); attempt++) {
      const wait = Number(res.headers.get('retry-after') ?? attempt) * 1000
      if (!(wait <= MAX_WAIT_MS)) break
      await res.body?.cancel()
      await sleep(wait)
      res = await send(url, { headers })
    }
    return res
  }
}

/** Search through a running API. */
export function httpSearch(baseUrl: string, options: HttpSearchOptions = {}): GoldenSearch {
  const ask = asker(options)
  const sleep = options.sleep ?? (ms => Bun.sleep(ms))
  return async ({ q, proximity, countries, types }) => {
    const url = new URL('/v1/suggest', baseUrl)
    url.searchParams.set('q', q)
    url.searchParams.set('limit', '5')
    if (proximity) url.searchParams.set('proximity', `${proximity.lat},${proximity.lng}`)
    if (countries) url.searchParams.set('countries', countries.join(','))
    if (types) url.searchParams.set('types', types.join(','))
    let res = await ask(url)
    // The house numbers or part of the index did not answer in time: a street without its number is no miss of the ranking.
    for (let attempt = 1; res.ok && res.headers.get('x-mapshq-degraded') === '1'; attempt++) {
      if (attempt >= (options.attempts ?? 4)) {
        options.onDegraded?.(q)
        break
      }
      await res.body?.cancel()
      await sleep(attempt * 1000)
      res = await ask(url)
    }
    if (!res.ok) throw new Error(`${url.pathname}?q=${q}: HTTP ${res.status}`)
    const body = await res.json() as { results: Array<{ id?: string, text: string }> }
    return body.results.map(r => ({ id: r.id, text: r.text }))
  }
}

/** Whether the release a running API serves has a feature (`EvaluateOptions.inRelease`). */
export function httpInRelease(baseUrl: string, options: HttpSearchOptions = {}): (id: string) => Promise<boolean> {
  const ask = asker(options)
  return async (id) => {
    const url = new URL(`/v1/retrieve/${encodeURIComponent(id)}`, baseUrl)
    const res = await ask(url)
    await res.body?.cancel()
    if (!res.ok && res.status !== 404) throw new Error(`${url.pathname}: HTTP ${res.status}`)
    return res.ok
  }
}
