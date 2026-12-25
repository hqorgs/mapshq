/**
 * The synthetic checks StatusHQ polls (#107): is the data fresh, does search
 * find what it should, are the tiles healthy. StatusHQ judges a check by its
 * status code only, so each report carries `ok`, and the actions answer 200
 * for an ok report and 503 for any other (routes/api.ts, config/mapshq.ts
 * `monitoring`).
 *
 * Everything runs in this process: no key, no metering, so probe traffic
 * never shows in usage, billing or scraping detection.
 */
import type { GoldenRow, GoldenSearch } from '../Search/golden'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { liveRelease } from '../Admin/pipeline'
import { dbTime } from '../Support/dbValues'
import { rankOf } from '../Search/golden'
import { localSearch } from '../Search/goldenSearch'

const DAY_MS = 86_400_000

// ---------------------------------------------------------------- data ----

export interface DataFreshnessReport {
  ok: boolean
  /** `fresh`, `stale` (older than `staleAfterDays`), or `none` (no release is live). */
  state: 'fresh' | 'stale' | 'none'
  release: string | null
  /** The release this process serves, when it differs from the pointer (a swap not yet picked up). */
  serving: string | null
  activatedAt: string | null
  build: { id: number, status: string, finishedAt: string | null } | null
  ageDays: number | null
  staleAfterDays: number
  countries: Array<{ country: string, level: string, addressPoints: number, streets: number, places: number, postcodes: number }>
  totals: { countries: number, addressPoints: number, streets: number, places: number, postcodes: number }
}

/**
 * `GET /api/health/data`: the live release, when its build finished, and its
 * counts per country. Not ok when no release is live or its build is older
 * than `refresh.staleDays`, the monthly refresh plus its grace (#42).
 */
export async function dataFreshness(now: Date = new Date()): Promise<DataFreshnessReport> {
  const live = await liveRelease()
  const staleAfterDays = Number(config.mapshq.refresh.staleDays)
  const row = live.release
    ? await db.selectFrom('index_builds').select(['id', 'status', 'finished_at']).where('release', '=', live.release).executeTakeFirst() as { id: number, status: string, finished_at: unknown } | undefined
    : undefined
  const finishedAt = dbTime(row?.finished_at)
  const builtAt = finishedAt ?? live.activatedAt
  const ageDays = builtAt ? Math.round((now.getTime() - Date.parse(builtAt)) / DAY_MS * 10) / 10 : null

  const coverage = row
    ? await db.selectFrom('country_coverages').select(['country', 'level', 'address_points', 'streets', 'places', 'postcodes']).where('index_build_id', '=', Number(row.id)).orderBy('country', 'asc').execute() as Array<{ country: string, level: string, address_points: number, streets: number, places: number, postcodes: number }>
    : []
  const countries = coverage.map(c => ({ country: c.country, level: c.level, addressPoints: Number(c.address_points), streets: Number(c.streets), places: Number(c.places), postcodes: Number(c.postcodes) }))
  const sum = (key: 'addressPoints' | 'streets' | 'places' | 'postcodes') => countries.reduce((n, c) => n + c[key], 0)

  const state = !live.release ? 'none' : ageDays !== null && ageDays > staleAfterDays ? 'stale' : 'fresh'
  return {
    ok: state === 'fresh',
    state,
    release: live.release,
    serving: live.serving,
    activatedAt: live.activatedAt,
    build: row ? { id: Number(row.id), status: row.status, finishedAt } : null,
    ageDays,
    staleAfterDays,
    countries,
    totals: { countries: countries.length, addressPoints: sum('addressPoints'), streets: sum('streets'), places: sum('places'), postcodes: sum('postcodes') },
  }
}

// -------------------------------------------------------------- search ----

export type MonitoringQuery = Pick<GoldenRow, 'q' | 'countries' | 'proximity' | 'expectText' | 'expectId' | 'maxRank'>

export interface SearchProbeReport {
  ok: boolean
  region: string
  q: string
  expected: string
  /** 1-based rank of the expected result in the answer, or null when it is missing. */
  rank: number | null
  maxRank: number
  /** Server time of the search, in milliseconds. */
  ms: number
  budgetMs: number
  /** Took longer than `budgetMs`. Reported, never a failure: people got their answer. */
  slow: boolean
  /** Why it is not ok; empty when it is. */
  reason: string
}

/** The regions with configured queries: one health route each. */
export function monitoringRegions(): string[] {
  return Object.keys(config.mapshq.monitoring.queries).filter(region => (config.mapshq.monitoring.queries[region] ?? []).length > 0)
}

/** The query a probe at `now` asks: the region's list in turn, one a minute. */
export function queryAt(queries: readonly MonitoringQuery[], now: Date): MonitoringQuery {
  return queries[Math.floor(now.getTime() / 60_000) % queries.length]!
}

export interface SearchProbeOptions {
  now?: Date
  search?: GoldenSearch
  clock?: () => number
  queries?: readonly MonitoringQuery[]
  budgetMs?: number
}

/**
 * `GET /api/health/search/<region>`: one known query through the search
 * pipeline. Ok only when its expected result is in the top `maxRank` (3
 * unless the query says otherwise). A 200 with the wrong answer is exactly
 * what this is here to catch. A right answer that took longer than the budget
 * is `slow`, not down: StatusHQ shows a 503 to customers as an outage, and
 * lasting slowness has its own alert, on what visitors waited (`mapshq.slo`).
 * A search that fails is tried once more, so one that ran out of time beside a
 * costly one is not an outage either (#262).
 */
export async function searchProbe(region: string, options: SearchProbeOptions = {}): Promise<SearchProbeReport> {
  const queries = options.queries ?? config.mapshq.monitoring.queries[region] ?? []
  const budgetMs = options.budgetMs ?? Number(config.mapshq.monitoring.budgetMs)
  if (!queries.length)
    return { ok: false, region, q: '', expected: '', rank: null, maxRank: 0, ms: 0, budgetMs, slow: false, reason: `No monitoring queries are configured for ${region}.` }

  const query = queryAt(queries, options.now ?? new Date())
  const maxRank = query.maxRank ?? 3
  const expected = query.expectText ?? query.expectId ?? ''
  const clock = options.clock ?? (() => performance.now())
  const base = { region, q: query.q, expected, maxRank, budgetMs }
  try {
    const search = options.search ?? await localSearch()
    const ask = () => search({ q: query.q, ...(query.countries ? { countries: query.countries } : {}), ...(query.proximity ? { proximity: query.proximity } : {}) })
    const started = clock()
    const hits = await ask().catch(ask)
    const ms = Math.round((clock() - started) * 10) / 10
    const rank = rankOf(hits, { ...query, class: 'clean', country: query.countries?.[0] ?? '' })
    const reason = rank === null
      ? `"${expected}" is not among the ${hits.length} results`
      : rank > maxRank ? `"${expected}" came back at rank ${rank}, below the top ${maxRank}` : ''
    return { ...base, ok: !reason, rank, ms, slow: ms > budgetMs, reason }
  }
  catch (error) {
    return { ...base, ok: false, rank: null, ms: 0, slow: false, reason: `search failed: ${error instanceof Error ? error.message : String(error)}` }
  }
}

// --------------------------------------------------------------- tiles ----

export interface TileHealthReport {
  ok: boolean
  /** The latest check's status, or `unchecked` when none ran recently. */
  status: 'ok' | 'degraded' | 'failed' | 'unchecked'
  checkedAt: string | null
  planetDate: string | null
  ageDays: number | null
  buildStatus: string | null
  reason: string
}

/**
 * `GET /api/health/tiles`: what the hourly tile check (#170) last found.
 * Not ok when it found the tiles failed or stale, or when no check ran in
 * `monitoring.tileCheckMaxAgeMinutes`, so a stopped scheduler fails too.
 */
export async function tileHealth(now: Date = new Date()): Promise<TileHealthReport> {
  const row = await db.selectFrom('tile_health_checks').select(['status', 'planet_date', 'age_days', 'build_status', 'reason', 'created_at']).orderBy('id', 'desc').executeTakeFirst() as { status: string, planet_date: string | null, age_days: number | null, build_status: string | null, reason: string | null, created_at: unknown } | undefined
  const maxAgeMinutes = Number(config.mapshq.monitoring.tileCheckMaxAgeMinutes)
  if (!row)
    return { ok: false, status: 'unchecked', checkedAt: null, planetDate: null, ageDays: null, buildStatus: null, reason: 'No tile check has run yet.' }
  const checkedAt = dbTime(row.created_at)
  const minutes = checkedAt ? (now.getTime() - Date.parse(checkedAt)) / 60_000 : Number.POSITIVE_INFINITY
  const common = { checkedAt, planetDate: row.planet_date ?? null, ageDays: row.age_days === null ? null : Number(row.age_days), buildStatus: row.build_status ?? null }
  if (minutes > maxAgeMinutes)
    return { ...common, ok: false, status: 'unchecked', reason: `The last tile check ran ${Math.round(minutes)} minutes ago; it runs hourly.` }
  const status = row.status === 'ok' || row.status === 'degraded' || row.status === 'failed' ? row.status : 'failed'
  return { ...common, ok: status === 'ok', status, reason: row.reason ?? '' }
}

/** A report as StatusHQ reads it: 200 when ok, 503 when not, never cached. */
export function healthResponse(report: { ok: boolean }): Response {
  return new Response(JSON.stringify(report), {
    status: report.ok ? 200 : 503,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}
