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
import { RedisClient } from 'bun'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { createCounter, createMemoryAdmissionStore, detectSqlDialect, redisAdmissionStore, sqlCounterStore } from '@stacksjs/hq/meter'
import { route } from '@stacksjs/router'
import type { BillingMeter } from './entitlements'
import { ENDPOINT_METERS } from '../Models/UsageDaily'

export { ENDPOINT_METERS }
export type EndpointMeter = typeof ENDPOINT_METERS[number]

/** The billing meter each endpoint meter counts against (ADR 0005). */
export const BILLING_METER_OF: Readonly<Record<EndpointMeter, BillingMeter>> = Object.freeze({
  suggest_sessions: 'sessions',
  geocode_requests: 'requests',
  reverse_requests: 'requests',
  verify_requests: 'requests',
  batch_rows: 'requests',
})

/** The scope that marks a key as MapsHQ's own: never metered, never billed. */
export const INTERNAL_SCOPE = 'internal'

/** Who a unit is billed to. */
export interface MeteredKey {
  teamId: number
  projectId: number
  keyId: number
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
  const parse = (key: CounterKey): [number, number, number] => {
    const [team, project, apiKey] = key.owner.split(':').map(Number)
    if (!team || !project || !apiKey)
      throw new Error(`usage_daily: owner "${key.owner}" is not team:project:key`)
    return [team, project, apiKey]
  }

  async function read(key: CounterKey): Promise<number> {
    const [, , apiKey] = parse(key)
    const d = await spoken()
    const p = (n: number): string => d === 'postgres' ? `$${n}` : '?'
    const row = (await run(`SELECT count FROM usage_daily WHERE api_key_id = ${p(1)} AND meter = ${p(2)} AND day = ${p(3)} LIMIT 1`, [apiKey, key.meter, key.period]))[0]
    return Number(row?.count ?? 0)
  }

  return {
    read,
    async add(delta) {
      const [team, project, apiKey] = parse(delta)
      const d = await spoken()
      const values = [team, project, apiKey, delta.meter, delta.period, delta.delta]
      if (d === 'mysql') {
        await run(
          'INSERT INTO usage_daily (team_id, project_id, api_key_id, meter, day, count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) '
          + 'ON DUPLICATE KEY UPDATE count = count + VALUES(count), updated_at = CURRENT_TIMESTAMP',
          values,
        )
        return read(delta)
      }
      const p = (n: number): string => d === 'postgres' ? `$${n}` : '?'
      const row = (await run(
        `INSERT INTO usage_daily (team_id, project_id, api_key_id, meter, day, count, created_at, updated_at) VALUES (${p(1)}, ${p(2)}, ${p(3)}, ${p(4)}, ${p(5)}, ${p(6)}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) `
        + 'ON CONFLICT (api_key_id, meter, day) DO UPDATE SET count = usage_daily.count + EXCLUDED.count, updated_at = CURRENT_TIMESTAMP '
        + 'RETURNING count',
        values,
      ))[0]
      return row ? Number(row.count ?? 0) : null
    },
  }
}

interface CacheConfig {
  driver?: string
  prefix?: string
  drivers?: { redis?: { url?: string, host?: string, port?: number, username?: string, password?: string, database?: number } }
}

/** The Redis URL the framework cache uses: `REDIS_URL`, else one built from its parts. */
function cacheRedisUrl(cache: CacheConfig): string {
  const redis = cache.drivers?.redis ?? {}
  if (redis.url)
    return redis.url
  const auth = redis.password ? `${encodeURIComponent(redis.username ?? '')}:${encodeURIComponent(redis.password)}@` : ''
  return `redis://${auth}${redis.host || 'localhost'}:${redis.port || 6379}/${redis.database ?? 0}`
}

/**
 * Where quota admissions (#80) are coordinated: the cache's Redis when the
 * cache runs on Redis (production, every API process shares one count), the
 * process's own memory otherwise (development and tests, one process).
 * Decided on first use, so it follows the configuration the app booted with.
 */
let admissionStore: SharedAdmissionStore | undefined

function resolveAdmissionStore(): SharedAdmissionStore {
  if (admissionStore)
    return admissionStore
  const cache = config.cache as CacheConfig
  admissionStore = cache.driver === 'redis'
    ? redisAdmissionStore(new RedisClient(cacheRedisUrl(cache)), { prefix: `${cache.prefix ?? ''}mapshq:` })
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
    dailyCounter.record(`${key.teamId}:${key.projectId}:${key.keyId}`, meter, quantity)
}

/**
 * Decide one unit of `meter` for a team before its request runs (#80), and
 * count it in the month when taken. Across processes when the cache is on
 * Redis. A unit the request then does not spend goes back with `releaseUnit`.
 */
export function admitUnit(teamId: number, meter: BillingMeter, allowance: number | null, policy: MeterPolicy): Promise<Admission> {
  return usageCounter.admitShared(teamId, meter, allowance, policy)
}

/** Give back an admitted unit the request did not spend. Once; a refused admission gives back nothing. */
export function releaseUnit(admission: Admission): void {
  usageCounter.release(admission)
}

const primed = new Map<number, Promise<void>>()
const MAX_PRIMED_TEAMS = 20_000

/**
 * Load a team's stored monthly totals the first time this process sees it,
 * so decisions after a restart (#80, #83) are not made from zero. Awaited
 * once per team per process; after that it is a resolved promise. A failed
 * read is logged by the counter and not retried until `resetUsageMeters`.
 */
export function primeTeam(teamId: number): Promise<void> {
  let running = primed.get(teamId)
  if (!running) {
    running = Promise.all([usageCounter.prime(teamId, 'sessions'), usageCounter.prime(teamId, 'requests')]).then(() => {})
    if (primed.size >= MAX_PRIMED_TEAMS)
      primed.delete(primed.keys().next().value!)
    primed.set(teamId, running)
  }
  else {
    primed.delete(teamId)
    primed.set(teamId, running)
  }
  return running
}

/** Write every buffered unit now: on shutdown, and in tests. */
export async function flushUsage(): Promise<void> {
  await Promise.all([usageCounter.flush(), dailyCounter.flush()])
}

/**
 * Forget every count this process holds, writing nothing (tests): for after
 * the database is emptied, when team ids start again and would otherwise
 * inherit the counts of the teams that had them before.
 */
export function resetUsageMeters(): void {
  usageCounter.reset()
  dailyCounter.reset()
  primed.clear()
  admissionStore = undefined
}
