/**
 * Usage metering (#75), on `@stacksjs/hq/meter`.
 *
 * Two counters, both buffered in memory on the request path and folded into
 * the database every `metering.flushSeconds` (config/mapshq.ts) by one
 * additive upsert per row, so no request waits on a write:
 *
 * - `usageCounter`: per team and month, in the framework's `usage_counters`,
 *   under the two billing meters the plans allow (`sessions`, `requests`,
 *   ADR 0005). Quotas (#80), overage (#79) and the usage endpoint (#83) read
 *   these.
 * - `dailyCounter`: per API key, endpoint meter and UTC day, in `usage_daily`
 *   (app/Models/UsageDaily.ts), for the dashboard's breakdown. Every unit is
 *   recorded in both, so a team's daily rows sum to its monthly counters.
 *
 * Only a successful request is billed, and only in the unit its action chose
 * (#54): `session`, `request`, or `none` for a call inside a session already
 * counted. Keys carrying the `internal` scope (probes, load tests) are never
 * metered.
 *
 * A graceful stop flushes (the router's `stopping` hook, inside the drain
 * window, and the counter's own SIGTERM handler); a hard crash loses at most
 * one flush interval of counts.
 *
 * Quotas (#80) admit a unit against the monthly counter before the request
 * runs (`admitUnit`) and give it back when the request fails or turns out to
 * cost nothing (`releaseUnit`).
 */

import type { Admission, CounterKey, CounterStore, MeterPolicy, SharedAdmissionStore, SqlClient, SqlDialect, UsageCounter } from '@stacksjs/hq/meter'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { createCounter, createMemoryAdmissionStore, detectSqlDialect, periodFor, redisAdmissionStore, sqlCounterStore } from '@stacksjs/hq/meter'
import { route } from '@stacksjs/router'
import type { UsageSource } from '../Models/UsageDaily'
import type { BillingMeter } from './entitlements'
import { ENDPOINT_METERS, USAGE_SOURCES } from '../Models/UsageDaily'
import { getSharedRedis } from '../Support/redis'
import { flushRequestStats, resetRequestStats } from './request-stats'
import { INTERNAL_SCOPE } from './scopes'

export { ENDPOINT_METERS }
export type EndpointMeter = typeof ENDPOINT_METERS[number]

/** The billing meter each endpoint meter counts against (ADR 0005). */
export const BILLING_METER_OF: Readonly<Record<EndpointMeter, BillingMeter>> = Object.freeze({
  suggest_sessions: 'sessions',
  geocode_requests: 'requests',
  geocode_permanent: 'geocode_permanent',
  reverse_requests: 'requests',
  verify_requests: 'requests',
  batch_rows: 'requests',
  postcode_requests: 'requests',
  timezone_requests: 'requests',
  boundary_requests: 'requests',
  tilequery_requests: 'requests',
  static_maps: 'requests',
  directions: 'requests',
  matrix_elements: 'requests',
  isochrone_contours: 'requests',
  match: 'requests',
  optimize_stops: 'requests',
  elevation: 'requests',
  navigation: 'sessions',
  geofence_evaluations: 'requests',
  ip_requests: 'requests',
})

export { INTERNAL_SCOPE }

/** Who a unit is billed to. */
export interface MeteredKey {
  teamId: number
  projectId: number
  keyId: number
  /** Where the unit was spent (#124); `api` when absent. Billed alike, labelled apart. */
  source?: UsageSource
}

/** A daily counter's owner: `team:project:key:source`. */
export function dailyOwner(key: MeteredKey): string {
  return `${key.teamId}:${key.projectId}:${key.keyId}:${key.source ?? 'api'}`
}

/** A daily counter owner read back; owners written before sources existed are `api`. */
export function parseDailyOwner(owner: string): { teamId: number, projectId: number, keyId: number, source: UsageSource } | null {
  const [team, project, apiKey, source = 'api'] = owner.split(':')
  const ids = [team, project, apiKey].map(Number)
  if (!ids.every(n => Number.isSafeInteger(n) && n > 0) || !(USAGE_SOURCES as readonly string[]).includes(source))
    return null
  return { teamId: ids[0]!, projectId: ids[1]!, keyId: ids[2]!, source: source as UsageSource }
}

function flushMs(): number {
  return Math.max(0, Number(config.mapshq.metering.flushSeconds)) * 1000
}

/**
 * `usage_daily` as a counter store: the counter's owner is `team:project:key`
 * and its period the day. `add` is an upsert whose update adds on the
 * database's side, so any number of processes converge on one count.
 */
export function usageDailyStore(client: SqlClient): CounterStore {
  let dialect: Promise<SqlDialect> | undefined
  const spoken = (): Promise<SqlDialect> => (dialect ??= detectSqlDialect(client).catch((error) => {
    dialect = undefined
    throw error
  }))
  const run = async (sql: string, params: unknown[]): Promise<Array<Record<string, unknown>>> => {
    const result = await (client.unsafe(sql, params) as PromiseLike<unknown>)
    return Array.isArray(result) ? result as Array<Record<string, unknown>> : []
  }
  const parse = (key: CounterKey): { teamId: number, projectId: number, keyId: number, source: UsageSource } => {
    const owner = parseDailyOwner(key.owner)
    if (!owner)
      throw new Error(`usage_daily: owner "${key.owner}" is not team:project:key:source`)
    return owner
  }

  async function read(key: CounterKey): Promise<number> {
    const { keyId, source } = parse(key)
    const d = await spoken()
    const p = (n: number): string => d === 'postgres' ? `$${n}` : '?'
    const row = (await run(`SELECT count FROM usage_daily WHERE api_key_id = ${p(1)} AND meter = ${p(2)} AND day = ${p(3)} AND source = ${p(4)} LIMIT 1`, [keyId, key.meter, key.period, source]))[0]
    return Number(row?.count ?? 0)
  }

  return {
    read,
    async add(delta) {
      const { teamId, projectId, keyId, source } = parse(delta)
      const d = await spoken()
      const values = [teamId, projectId, keyId, delta.meter, delta.period, source, delta.delta]
      if (d === 'mysql') {
        await run(
          'INSERT INTO usage_daily (team_id, project_id, api_key_id, meter, day, source, count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) '
          + 'ON DUPLICATE KEY UPDATE count = count + VALUES(count), updated_at = CURRENT_TIMESTAMP',
          values,
        )
        return read(delta)
      }
      const p = (n: number): string => d === 'postgres' ? `$${n}` : '?'
      const row = (await run(
        `INSERT INTO usage_daily (team_id, project_id, api_key_id, meter, day, source, count, created_at, updated_at) VALUES (${p(1)}, ${p(2)}, ${p(3)}, ${p(4)}, ${p(5)}, ${p(6)}, ${p(7)}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) `
        + 'ON CONFLICT (api_key_id, meter, day, source) DO UPDATE SET count = usage_daily.count + EXCLUDED.count, updated_at = CURRENT_TIMESTAMP '
        + 'RETURNING count',
        values,
      ))[0]
      return row ? Number(row.count ?? 0) : null
    },
  }
}

/**
 * Where quota admissions (#80) are coordinated: the shared Redis client when
 * the cache runs on Redis (production, every API process shares one count), the
 * process's own memory otherwise (development and tests, one process).
 * Decided on first use, so it follows the configuration the app booted with.
 */
let admissionStore: SharedAdmissionStore | undefined

function resolveAdmissionStore(): SharedAdmissionStore {
  if (admissionStore)
    return admissionStore
  const redis = getSharedRedis()
  admissionStore = redis
    ? redisAdmissionStore(redis.client, { prefix: redis.prefix })
    : createMemoryAdmissionStore()
  return admissionStore
}

const cacheAdmissionStore: SharedAdmissionStore = {
  incrBy: (key, by, ttl) => resolveAdmissionStore().incrBy(key, by, ttl),
  setIfAbsent: (key, value, ttl) => resolveAdmissionStore().setIfAbsent(key, value, ttl),
}

export const usageCounter: UsageCounter = createCounter({
  store: sqlCounterStore(db, { dialect: 'auto' }),
  period: 'month',
  flushMs: flushMs(),
  sharedStore: cacheAdmissionStore,
  leaseSize: Math.max(1, Math.floor(Number(config.mapshq.metering.leaseSize ?? 10))),
})

export const dailyCounter: UsageCounter = createCounter({
  store: usageDailyStore(db),
  period: 'day',
  flushMs: flushMs(),
})

route.stopping('usage-meter', flushUsage)

/** Whether units spent with this key are billed. */
export function isBillableKey(key: { scopes: readonly string[] }): boolean {
  return !key.scopes.includes(INTERNAL_SCOPE)
}

/** Note `quantity` units of `meter` spent by `key`. Maps only: never awaits, never writes. */
export function recordUsage(key: MeteredKey, meter: EndpointMeter, quantity = 1): void {
  if (!(quantity > 0))
    return
  recordMonthly(key, meter, quantity)
  recordDaily(key, meter, quantity)
}

/** The team's monthly billing counter only. */
export function recordMonthly(key: MeteredKey, meter: EndpointMeter, quantity = 1): void {
  if (quantity > 0)
    usageCounter.record(key.teamId, BILLING_METER_OF[meter], quantity)
}

/** The per-key daily row only: for a unit whose monthly count an admission already took. */
export function recordDaily(key: MeteredKey, meter: EndpointMeter, quantity = 1): void {
  if (quantity > 0)
    dailyCounter.record(dailyOwner(key), meter, quantity)
}

/**
 * Decide `quantity` units of `meter` for a team before its work runs (#80),
 * all or none, and count them in the month when taken. Across processes when
 * the cache is on Redis. Units the work then does not spend go back with
 * `releaseUnit`.
 */
export function admitUnit(teamId: number, meter: BillingMeter, allowance: number | null, policy: MeterPolicy, quantity = 1): Promise<Admission> {
  return usageCounter.admitShared(teamId, meter, allowance, policy, quantity)
}

/**
 * Give back admitted units the work did not spend: all of them, or
 * `quantity`. Never more than were taken; a refused admission gives back
 * nothing. Takes the stored fields of an admission too, so a queue worker can
 * give back what a request process admitted.
 */
export function releaseUnit(admission: Pick<Admission, 'meter' | 'accept' | 'counted'>, quantity?: number): void {
  usageCounter.release(admission, quantity)
}

/**
 * Take `quantity` units of `meter` back out of a key's daily row for `day`
 * (`YYYY-MM-DD`): the per-key half of a refund whose monthly half
 * `releaseUnit` gives back, so the daily rows still sum to the month.
 */
export async function refundDaily(key: MeteredKey, meter: EndpointMeter, day: string, quantity: number): Promise<void> {
  if (!(quantity > 0))
    return
  // The daily counter only adds; a refund is a negative delta on the same row.
  await usageDailyStore(db).add({ owner: dailyOwner(key), meter, period: day, delta: -Math.floor(quantity) })
}

const primed = new Map<string, Promise<void>>()
const MAX_PRIMED_ENTRIES = 50_000

/**
 * Load a team's stored monthly totals the first time this process sees it in
 * the current UTC month, so decisions after a restart or month rollover
 * (#80, #83) are not made from zero.
 */
export function primeTeam(teamId: number): Promise<void> {
  const key = `${periodFor('month', new Date())}:${teamId}`
  let running = primed.get(key)
  if (!running) {
    running = Promise.all([
      usageCounter.prime(teamId, 'sessions'),
      usageCounter.prime(teamId, 'requests'),
      usageCounter.prime(teamId, 'geocode_permanent'),
    ]).then(() => {})
    if (primed.size >= MAX_PRIMED_ENTRIES)
      primed.delete(primed.keys().next().value!)
    primed.set(key, running)
  }
  else {
    // Least recently used goes first: a hit moves the team to the back.
    primed.delete(key)
    primed.set(key, running)
  }
  return running
}

/** Write every buffered unit now: on shutdown, and in tests. */
export async function flushUsage(): Promise<void> {
  await Promise.all([usageCounter.flush(), dailyCounter.flush(), flushRequestStats()])
}

/**
 * Forget every count this process holds, writing nothing (tests): for after
 * the database is emptied, when team ids start again and would otherwise
 * inherit the counts of the teams that had them before.
 */
export function resetUsageMeters(): void {
  usageCounter.reset()
  dailyCounter.reset()
  resetRequestStats()
  primed.clear()
  admissionStore = undefined
}
