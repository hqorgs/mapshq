/**
 * Every answer a key's request got, by status, caller country and latency
 * (#121): the overview's error rate, median latency and breakdowns. Counted in
 * memory on the request path (a Map lookup and a few additions) and written to
 * `request_stats` on the metering flush interval with one upsert per row,
 * whose update adds on the database's side so any number of processes
 * converge. A failed write is logged and dropped, as the usage counters do:
 * these are observations, never what anyone is billed for.
 */

import type { SqlClient, SqlDialect } from '@stacksjs/hq/meter'
import type { UsageSource } from '../Models/UsageDaily'
import type { EndpointMeter } from './meter'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { detectSqlDialect } from '@stacksjs/hq/meter'
import { log } from '@stacksjs/logging'
import { route } from '@stacksjs/router'
import { EDGE_REPLAY_STATUS } from '../Edge/origin'
import { LATENCY_BUCKETS_MS, LATENCY_COLUMNS, UNKNOWN_COUNTRY } from '../Models/RequestStat'

/** One answered request, as the meter middleware saw it. */
export interface ObservedRequest {
  teamId: number
  projectId: number
  keyId: number
  endpoint: EndpointMeter
  status: number
  durationMs: number
  /** `CF-IPCountry`, as sent; anything but two letters is unknown. */
  country?: string | null
  source?: UsageSource
  /** The route without any id after it (`/v1/suggest`), for the five-minute windows (#111); the meter when not given. */
  route?: string
  at?: Date
}

interface PendingRow {
  teamId: number
  projectId: number
  keyId: number
  endpoint: EndpointMeter
  day: string
  status: number
  country: string
  source: UsageSource
  count: number
  totalMs: number
  buckets: number[]
}

/** One endpoint's answers in one five-minute window (#111, `request_windows`). */
interface PendingWindow {
  windowStart: string
  route: string
  count: number
  errors: number
  buckets: number[]
}

const pending = new Map<string, PendingRow>()
const pendingWindows = new Map<string, PendingWindow>()
let timer: ReturnType<typeof setInterval> | undefined

/** The bucket a duration falls in: the first bound it does not exceed, or the overflow. */
export function latencyBucket(durationMs: number): number {
  const at = LATENCY_BUCKETS_MS.findIndex(bound => durationMs <= bound)
  return at === -1 ? LATENCY_BUCKETS_MS.length : at
}

/** The five-minute window (`config.mapshq.slo.windowMinutes`) a moment falls in, as `YYYY-MM-DDTHH:MM` UTC. */
export function windowStart(at: Date, minutes: number = Number(config.mapshq.slo.windowMinutes) || 5): string {
  const span = Math.max(1, Math.trunc(minutes)) * 60_000
  return new Date(Math.floor(at.getTime() / span) * span).toISOString().slice(0, 16)
}

/** `CF-IPCountry` read as a country: two letters, upper case, or `XX`. Cloudflare's own `XX` and `T1` (Tor) stay unknown. */
export function requestCountry(raw: string | null | undefined): string {
  const code = String(raw ?? '').trim().toUpperCase()
  return /^[A-Z]{2}$/.test(code) && code !== 'T1' ? code : UNKNOWN_COUNTRY
}

function flushMs(): number {
  return Math.max(0, Number(config.mapshq.metering.flushSeconds)) * 1000
}

function schedule(): void {
  const every = flushMs()
  if (timer || every === 0)
    return
  timer = setInterval(() => {
    void flushRequestStats()
  }, every)
  ;(timer as { unref?: () => void }).unref?.()
}

/** Count one answered request. Never awaits and never throws. */
export function recordRequest(observed: ObservedRequest): void {
  if (!Number.isFinite(observed.status) || observed.status < 100 || observed.status > 599)
    return
  const at = observed.at ?? new Date()
  const day = at.toISOString().slice(0, 10)
  const country = requestCountry(observed.country)
  const source = observed.source ?? 'api'
  const status = Math.trunc(observed.status)
  const id = `${observed.keyId}|${observed.endpoint}|${day}|${status}|${country}|${source}`
  let row = pending.get(id)
  if (!row) {
    row = { teamId: observed.teamId, projectId: observed.projectId, keyId: observed.keyId, endpoint: observed.endpoint, day, status, country, source, count: 0, totalMs: 0, buckets: LATENCY_COLUMNS.map(() => 0) }
    pending.set(id, row)
  }
  const duration = Number.isFinite(observed.durationMs) ? Math.max(0, observed.durationMs) : 0
  const bucket = latencyBucket(duration)
  row.count++
  row.totalMs += Math.round(duration)
  row.buckets[bucket]!++

  const start = windowStart(at)
  const route = (observed.route || observed.endpoint).slice(0, 64)
  const windowId = `${start}|${route}`
  let window = pendingWindows.get(windowId)
  if (!window) {
    window = { windowStart: start, route, count: 0, errors: 0, buckets: LATENCY_COLUMNS.map(() => 0) }
    pendingWindows.set(windowId, window)
  }
  window.count++
  if (status >= 500)
    window.errors++
  window.buckets[bucket]!++
  schedule()
}

let dialect: Promise<SqlDialect> | undefined

async function sqlDialect(client: SqlClient): Promise<SqlDialect> {
  return await (dialect ??= detectSqlDialect(client).catch((error) => {
    dialect = undefined
    throw error
  }))
}

async function upsertWindow(client: SqlClient, window: PendingWindow): Promise<void> {
  const d = await sqlDialect(client)
  const columns = ['window_start', 'route', 'count', 'errors', ...LATENCY_COLUMNS]
  const values = [window.windowStart, window.route, window.count, window.errors, ...window.buckets]
  const added = ['count', 'errors', ...LATENCY_COLUMNS]
  const marks = values.map((_, i) => d === 'postgres' ? `$${i + 1}` : '?').join(', ')
  const insert = `INSERT INTO request_windows (${columns.join(', ')}, created_at, updated_at) VALUES (${marks}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) `
  const sql = d === 'mysql'
    ? `${insert}ON DUPLICATE KEY UPDATE ${added.map(c => `${c} = ${c} + VALUES(${c})`).join(', ')}, updated_at = CURRENT_TIMESTAMP`
    : `${insert}ON CONFLICT (window_start, route) DO UPDATE SET ${added.map(c => `${c} = request_windows.${c} + EXCLUDED.${c}`).join(', ')}, updated_at = CURRENT_TIMESTAMP`
  await (client.unsafe(sql, values) as PromiseLike<unknown>)
}

async function upsert(client: SqlClient, row: PendingRow): Promise<void> {
  const d = await sqlDialect(client)
  const columns = ['team_id', 'project_id', 'api_key_id', 'endpoint', 'day', 'status', 'country', 'source', 'count', 'latency_total_ms', ...LATENCY_COLUMNS]
  const values = [row.teamId, row.projectId, row.keyId, row.endpoint, row.day, row.status, row.country, row.source, row.count, row.totalMs, ...row.buckets]
  const added = ['count', 'latency_total_ms', ...LATENCY_COLUMNS]
  const marks = values.map((_, i) => d === 'postgres' ? `$${i + 1}` : '?').join(', ')
  const insert = `INSERT INTO request_stats (${columns.join(', ')}, created_at, updated_at) VALUES (${marks}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) `
  const sql = d === 'mysql'
    ? `${insert}ON DUPLICATE KEY UPDATE ${added.map(c => `${c} = ${c} + VALUES(${c})`).join(', ')}, updated_at = CURRENT_TIMESTAMP`
    : `${insert}ON CONFLICT (api_key_id, endpoint, day, status, country, source) DO UPDATE SET ${added.map(c => `${c} = request_stats.${c} + EXCLUDED.${c}`).join(', ')}, updated_at = CURRENT_TIMESTAMP`
  await (client.unsafe(sql, values) as PromiseLike<unknown>)
}

/** Write every buffered row now: on the interval, on shutdown, and in tests. */
export async function flushRequestStats(): Promise<void> {
  if (pending.size === 0 && pendingWindows.size === 0)
    return
  const rows = [...pending.values()]
  const windows = [...pendingWindows.values()]
  pending.clear()
  pendingWindows.clear()
  for (const window of windows) {
    try {
      await upsertWindow(db as unknown as SqlClient, window)
    }
    catch (error) {
      log.warn(`[request-stats] dropped ${window.count} request(s) of the ${window.windowStart} window: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  for (const row of rows) {
    try {
      await upsert(db as unknown as SqlClient, row)
    }
    catch (error) {
      log.warn(`[request-stats] dropped ${row.count} request(s) of key ${row.keyId} on ${row.day}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

/** Forget everything buffered, writing nothing (tests, after the database is emptied). */
export function resetRequestStats(): void {
  pending.clear()
  pendingWindows.clear()
}

route.stopping('request-stats', flushRequestStats)

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

export interface RequestStatsFilters {
  /** First and last day, `YYYY-MM-DD`, UTC, inclusive. */
  from: string
  to: string
  projectId?: number
  keyId?: number
  endpoint?: EndpointMeter
}

export interface RequestStatsReport {
  from: string
  to: string
  /** Every answer counted in the range. */
  total: number
  /** Answers with a status of 400 or more, refusals included. */
  errors: number
  /** Of those, 500 or more: the service's own failures. */
  serverErrors: number
  /** `errors / total`; `null` with no requests. */
  errorRate: number | null
  /**
   * Requests the API edge cache answered (#62, ADR 0011). The edge replays
   * each one here to bill it, and the replay is answered 204, which nothing
   * else on these endpoints returns.
   */
  edgeHits: number
  /** `edgeHits` over every successful (2xx) answer: the edge hit ratio; `null` with none. */
  edgeHitRatio: number | null
  /** Median time to answer, in milliseconds, from the latency buckets; `null` with no requests. */
  medianMs: number | null
  /** True when the median lies past the last bucket, so `medianMs` is that bound and the real one is higher. */
  medianOver: boolean
  /** The time 95 in 100 answers were inside, read the same way; `null` with no requests. */
  p95Ms: number | null
  /** True when the p95 lies past the last bucket. */
  p95Over: boolean
  /** Most common first. */
  byStatus: Array<{ status: number, count: number }>
  /** Most requests first; `XX` is unknown. */
  byCountry: Array<{ country: string, count: number, errors: number }>
  /** One row per day with any request, oldest first. */
  daily: Array<{ day: string, count: number, errors: number }>
}

interface StatRow {
  day: string
  status: number
  country: string
  count: number
  buckets: number[]
}

/**
 * The median from bucket counts: the bucket holding the middle request, with
 * the position inside it interpolated between its bounds.
 */
export function medianFromBuckets(buckets: readonly number[]): { ms: number | null, over: boolean } {
  return quantileFromBuckets(buckets, 0.5)
}

/**
 * The latency below which a share `q` (0 to 1) of the counted requests fell,
 * read from bucket counts: exact to a bucket and interpolated within it.
 * `over` says it fell in the overflow bucket, past the last bound (#111 reads
 * the p95 this way).
 */
export function quantileFromBuckets(buckets: readonly number[], q: number): { ms: number | null, over: boolean } {
  const total = buckets.reduce((a, b) => a + b, 0)
  if (total === 0)
    return { ms: null, over: false }
  const target = total * Math.min(1, Math.max(0, q))
  let below = 0
  for (let i = 0; i < buckets.length; i++) {
    const inBucket = buckets[i]!
    if (inBucket > 0 && below + inBucket >= target) {
      if (i === LATENCY_BUCKETS_MS.length)
        return { ms: LATENCY_BUCKETS_MS[LATENCY_BUCKETS_MS.length - 1]!, over: true }
      const lower = i === 0 ? 0 : LATENCY_BUCKETS_MS[i - 1]!
      const upper = LATENCY_BUCKETS_MS[i]!
      return { ms: Math.round(lower + (upper - lower) * ((target - below) / inBucket)), over: false }
    }
    below += inBucket
  }
  return { ms: null, over: false }
}

/** The report for a team over a range: stored rows plus what this process has not yet written. */
export async function requestStatsReport(teamId: number, filters: RequestStatsFilters): Promise<RequestStatsReport> {
  let query = db.selectFrom('request_stats')
    .select(['day', 'status', 'country', 'count', ...LATENCY_COLUMNS])
    .where('team_id', '=', teamId)
    .where('day', '>=', filters.from)
    .where('day', '<=', filters.to)
  if (filters.projectId !== undefined)
    query = query.where('project_id', '=', filters.projectId)
  if (filters.keyId !== undefined)
    query = query.where('api_key_id', '=', filters.keyId)
  if (filters.endpoint !== undefined)
    query = query.where('endpoint', '=', filters.endpoint)
  const stored = await query.execute() as Array<Record<string, unknown>>
  const rows: StatRow[] = stored.map(r => ({
    day: String(r.day),
    status: Number(r.status),
    country: String(r.country),
    count: Number(r.count),
    buckets: LATENCY_COLUMNS.map(c => Number(r[c] ?? 0)),
  }))
  for (const row of pending.values()) {
    if (row.teamId !== teamId || row.day < filters.from || row.day > filters.to)
      continue
    if ((filters.projectId !== undefined && row.projectId !== filters.projectId) || (filters.keyId !== undefined && row.keyId !== filters.keyId) || (filters.endpoint !== undefined && row.endpoint !== filters.endpoint))
      continue
    rows.push({ day: row.day, status: row.status, country: row.country, count: row.count, buckets: row.buckets })
  }

  let total = 0
  let errors = 0
  let serverErrors = 0
  let succeeded = 0
  let edgeHits = 0
  const buckets = LATENCY_COLUMNS.map(() => 0)
  const byStatus = new Map<number, number>()
  const byCountry = new Map<string, { count: number, errors: number }>()
  const byDay = new Map<string, { count: number, errors: number }>()
  for (const row of rows) {
    const failed = row.status >= 400 ? row.count : 0
    total += row.count
    errors += failed
    if (row.status >= 500)
      serverErrors += row.count
    if (row.status >= 200 && row.status < 300)
      succeeded += row.count
    if (row.status === EDGE_REPLAY_STATUS)
      edgeHits += row.count
    row.buckets.forEach((n, i) => { buckets[i]! += n })
    byStatus.set(row.status, (byStatus.get(row.status) ?? 0) + row.count)
    const country = byCountry.get(row.country) ?? { count: 0, errors: 0 }
    country.count += row.count
    country.errors += failed
    byCountry.set(row.country, country)
    const day = byDay.get(row.day) ?? { count: 0, errors: 0 }
    day.count += row.count
    day.errors += failed
    byDay.set(row.day, day)
  }
  const median = medianFromBuckets(buckets)
  const p95 = quantileFromBuckets(buckets, 0.95)
  return {
    from: filters.from,
    to: filters.to,
    total,
    errors,
    serverErrors,
    errorRate: total === 0 ? null : errors / total,
    edgeHits,
    edgeHitRatio: succeeded === 0 ? null : edgeHits / succeeded,
    medianMs: median.ms,
    medianOver: median.over,
    p95Ms: p95.ms,
    p95Over: p95.over,
    byStatus: [...byStatus].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count || a.status - b.status),
    byCountry: [...byCountry].map(([country, v]) => ({ country, ...v })).sort((a, b) => b.count - a.count || a.country.localeCompare(b.country)),
    daily: [...byDay].map(([day, v]) => ({ day, ...v })).sort((a, b) => a.day.localeCompare(b.day)),
  }
}
