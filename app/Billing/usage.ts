/**
 * The usage report (#83): one function behind `GET /v1/usage`, the dashboard
 * (#121) and the HQ service usage route (#109), so all three give the same
 * numbers for the same team at the same moment.
 *
 * Totals are the team's monthly billing counters (`usage_counters`), the
 * same numbers quotas decide on (#80); the daily series comes from
 * `usage_daily`. Both include units this process has counted and not yet
 * written, so the report is never a flush interval behind. Reports are
 * reused per team and filter for `config.mapshq.usage.cacheSeconds`.
 */

import type { MeterReading } from '@stacksjs/hq/service'
import type { UsageReport, UsageState } from '@stacksjs/hq/meter'
import type { BillingMeter, MapsEntitlements, PlanKey } from './entitlements'
import type { EndpointMeter } from './meter'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { evaluate, nextPeriodStart, periodFor } from '@stacksjs/hq/meter'
import { entitlementsFor } from './entitlements'
import { BILLING_METER_OF, dailyCounter, ENDPOINT_METERS, parseDailyOwner, usageCounter } from './meter'
import { tileUsageByDay, tileUsageCollectedUntil } from '../Tiles/usage'
import { allowanceOf, quotaPolicy, upgradeUrl } from './policy'

export const BILLING_METERS: readonly BillingMeter[] = ['sessions', 'requests', 'geocode_permanent']

/** One billing meter: the HQ usage shape, plus what overage billing will charge. */
export interface MeterUsageReport extends UsageReport {
  meter: BillingMeter
  /** Units past the allowance so far: what a paid plan is billed for (#79). Free stops at the allowance. */
  overage: number
  /** `used` extended to the end of the period at this period's average daily rate. */
  projected: number
  /** `projected` past the allowance, on a plan that bills overage; `null` when it does not or the meter is unlimited. */
  projectedOverage: number | null
}

export interface DailyUsage {
  /** `YYYY-MM-DD`, UTC. */
  day: string
  meter: EndpointMeter
  count: number
  /** How many of `count` were spent in the dashboard playground (#124). */
  playground: number
}

/** Tile traffic on tiles.mapshq.org (#160): counted, not billed or limited (ADR 0005). */
export interface TileUsageReport {
  /** Tiles served this period, empty ones included. */
  requests: number
  /** TileJSON documents served; not part of `requests`. */
  tilejson: number
  /** Body bytes sent. */
  bytes: number
  /** How far collection has reached, ISO 8601; `null` before the first collection. Traffic after it is not in the numbers yet. */
  collectedUntil: string | null
  /** With `daily`: one row per day with any tile traffic, oldest first, narrowed like the endpoint series. */
  daily?: Array<{ day: string, requests: number, tilejson: number, bytes: number }>
}

export interface UsageReportBody {
  plan: PlanKey
  status: MapsEntitlements['status']
  period: { key: string, start: string, end: string }
  meters: MeterUsageReport[]
  tiles: TileUsageReport
  /** Present with `daily`: one row per day and endpoint meter with any use, oldest first. */
  daily?: DailyUsage[]
  /** The days `daily` covers, when `from` and `to` set them; `meters` and `period` are still this month's. */
  range?: { from: string, to: string }
  /** The filters the daily series was narrowed to, as given. */
  filters?: { project_id?: string, key_id?: string }
}

export interface UsageReportOptions {
  /** Add the per-day series. */
  daily?: boolean
  /** The UTC days the daily series covers, inclusive; the period's when absent. */
  range?: { from: string, to: string }
  /** Narrow the daily series to one project of the team (its id). */
  projectId?: number
  /** Narrow the daily series to one key of the team (its id). */
  keyId?: number
  /** Echoed in the report: the public ids the filters were given as. */
  filters?: { project_id?: string, key_id?: string }
  now?: Date
}

const cache = new Map<string, { value: UsageReportBody, until: number }>()
const MAX_USAGE_CACHE = 10_000

/** Forget cached reports (tests, and after a plan change made outside the framework). */
export function clearUsageCache(): void {
  cache.clear()
}

function setUsageCache(key: string, value: UsageReportBody, until: number): void {
  if (cache.size >= MAX_USAGE_CACHE) {
    const now = Date.now()
    for (const [k, v] of cache) {
      if (v.until <= now)
        cache.delete(k)
    }
    if (cache.size >= MAX_USAGE_CACHE)
      cache.delete(cache.keys().next().value!)
  }
  cache.set(key, { value, until })
}

/** Whole UTC days of the period gone by, counting today: what the projection divides by. */
function elapsedDays(start: Date, now: Date): number {
  return Math.max(1, Math.ceil((now.getTime() - start.getTime()) / 86_400_000))
}

/** A team's usage this month. */
export async function usageReport(teamId: number, options: UsageReportOptions = {}): Promise<UsageReportBody> {
  const now = options.now ?? new Date()
  const cacheKey = `${teamId}:${options.daily ? 1 : 0}:${options.projectId ?? ''}:${options.keyId ?? ''}:${options.range ? `${options.range.from}..${options.range.to}` : ''}:${periodFor('month', now)}`
  const ttl = Math.max(0, Number(config.mapshq.usage.cacheSeconds)) * 1000
  const hit = cache.get(cacheKey)
  if (!options.now && hit && hit.until > Date.now())
    return hit.value

  const granted = await entitlementsFor(teamId)
  const period = periodFor('month', now)
  const start = new Date(`${period}-01T00:00:00Z`)
  const end = nextPeriodStart('month', now)!
  const days = elapsedDays(start, now)
  const totalDays = Math.round((end.getTime() - start.getTime()) / 86_400_000)
  const policy = quotaPolicy(granted)

  const meters = await Promise.all(BILLING_METERS.map(async (meter): Promise<MeterUsageReport> => {
    const used = await usageCounter.read(teamId, meter, period)
    const limit = allowanceOf(granted, meter)
    const evaluation = evaluate(used, limit, policy)
    const projected = Math.round(used / days * totalDays)
    return {
      meter,
      used,
      limit,
      period,
      // A plan without the feature allows 0: having used none of it is not having used it up.
      state: used === 0 ? 'ok' : evaluation.state as UsageState,
      upgradeUrl: upgradeUrl(),
      overage: granted.overage && limit !== null ? Math.max(0, used - limit) : 0,
      projected,
      projectedOverage: granted.overage && limit !== null ? Math.max(0, projected - limit) : null,
    }
  }))

  const body: UsageReportBody = {
    plan: granted.plan,
    status: granted.status,
    period: { key: period, start: start.toISOString(), end: end.toISOString() },
    meters,
    tiles: await tileReport(teamId, start, end),
  }
  if (options.daily) {
    const series = options.range ?? { from: isoDay(start), to: isoDay(new Date(end.getTime() - 1)) }
    body.daily = await dailySeries(teamId, series, options)
    body.tiles.daily = (await tileUsageByDay(teamId, series.from, isoDay(new Date(Date.parse(`${series.to}T00:00:00Z`) + 86_400_000)), { projectId: options.projectId, keyId: options.keyId }))
      .map(day => ({ day: day.day, requests: day.tiles, tilejson: day.tilejson, bytes: day.bytes }))
    if (options.range)
      body.range = options.range
    if (options.filters && (options.filters.project_id || options.filters.key_id))
      body.filters = options.filters
  }
  if (ttl > 0 && !options.now)
    setUsageCache(cacheKey, body, Date.now() + ttl)
  return body
}

function isoDay(at: Date): string {
  return at.toISOString().slice(0, 10)
}

/** The team's tile traffic in `[start, end)`. */
async function tileReport(teamId: number, start: Date, end: Date): Promise<TileUsageReport> {
  const days = await tileUsageByDay(teamId, isoDay(start), isoDay(end))
  return {
    requests: days.reduce((sum, day) => sum + day.tiles, 0),
    tilejson: days.reduce((sum, day) => sum + day.tilejson, 0),
    bytes: days.reduce((sum, day) => sum + day.bytes, 0),
    collectedUntil: await tileUsageCollectedUntil(),
  }
}

/** Stored daily rows for the days given, plus what this process has not written yet. */
async function dailySeries(teamId: number, days: { from: string, to: string }, options: UsageReportOptions): Promise<DailyUsage[]> {
  let query = db.selectFrom('usage_daily')
    .select(['day', 'meter', 'project_id', 'api_key_id', 'source', 'count'])
    .where('team_id', '=', teamId)
    .where('day', '>=', days.from)
    .where('day', '<=', days.to)
  if (options.projectId !== undefined)
    query = query.where('project_id', '=', options.projectId)
  if (options.keyId !== undefined)
    query = query.where('api_key_id', '=', options.keyId)
  const rows = await query.execute() as Array<{ day: string, meter: string, source: string | null, count: number | string }>

  // Every unit, and the part of it spent in the dashboard playground (#124).
  const totals = new Map<string, { count: number, playground: number }>()
  const add = (day: string, meter: string, source: string | null | undefined, count: number): void => {
    const key = `${day}|${meter}`
    const total = totals.get(key) ?? { count: 0, playground: 0 }
    total.count += count
    if (source === 'playground')
      total.playground += count
    totals.set(key, total)
  }
  for (const row of rows)
    add(String(row.day), String(row.meter), row.source, Number(row.count))
  for (const delta of dailyCounter.buffered(`${teamId}:`)) {
    const owner = parseDailyOwner(delta.owner)
    if (!owner || delta.period < days.from || delta.period > days.to)
      continue
    if (options.projectId !== undefined && owner.projectId !== options.projectId)
      continue
    if (options.keyId !== undefined && owner.keyId !== options.keyId)
      continue
    add(delta.period, delta.meter, owner.source, delta.delta)
  }

  return [...totals]
    .filter(([key, total]) => total.count > 0 && (ENDPOINT_METERS as readonly string[]).includes(key.split('|')[1]!))
    .map(([key, total]) => {
      const [day, meter] = key.split('|') as [string, EndpointMeter]
      return { day, meter, count: total.count, playground: total.playground }
    })
    .sort((a, b) => a.day.localeCompare(b.day) || ENDPOINT_METERS.indexOf(a.meter) - ENDPOINT_METERS.indexOf(b.meter))
}

/** The same numbers as HQ meter readings, for the HQ service usage route (#109). */
export async function hqMeterReadings(teamId: number): Promise<MeterReading[]> {
  const report = await usageReport(teamId)
  const granted = await entitlementsFor(teamId)
  return [
    ...report.meters.map(meter => ({ meter: meter.meter, used: meter.used, limit: meter.limit, period: meter.period, policy: quotaPolicy(granted) })),
    // Counted, never limited (#160, ADR 0005).
    { meter: 'tiles', used: report.tiles.requests, limit: null, period: report.period.key },
  ]
}

/** UTC `YYYY-MM-DD` of the `days` days ending today, oldest first. */
function trailingDays(days: number, now: Date): string[] {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return Array.from({ length: days }, (_, i) => new Date(today - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10))
}

/**
 * Units each key of a project spent per day over the last `days` days,
 * oldest first, every endpoint meter together: the sparkline beside each key
 * on the keys page (#122). One query for the whole project, plus what this
 * process has counted and not yet written. A key with no use has all zeros.
 */
export async function keyUsageTrend(teamId: number, projectId: number, days = 14, now = new Date()): Promise<Map<number, number[]>> {
  const span = trailingDays(days, now)
  const index = new Map(span.map((day, i) => [day, i]))
  const trend = new Map<number, number[]>()
  const add = (keyId: number, day: string, meter: string, count: number): void => {
    const at = index.get(day)
    if (at === undefined || !(ENDPOINT_METERS as readonly string[]).includes(meter))
      return
    const row = trend.get(keyId) ?? Array.from({ length: days }, () => 0)
    row[at]! += count
    trend.set(keyId, row)
  }
  const rows = await db.selectFrom('usage_daily')
    .select(['api_key_id', 'day', 'meter', 'count'])
    .where('team_id', '=', teamId)
    .where('project_id', '=', projectId)
    .where('day', '>=', span[0]!)
    .where('day', '<=', span[span.length - 1]!)
    .execute() as Array<{ api_key_id: number | string, day: string, meter: string, count: number | string }>
  for (const row of rows)
    add(Number(row.api_key_id), String(row.day), String(row.meter), Number(row.count))
  for (const delta of dailyCounter.buffered(`${teamId}:${projectId}:`)) {
    const owner = parseDailyOwner(delta.owner)
    if (owner && owner.projectId === projectId)
      add(owner.keyId, delta.period, delta.meter, delta.delta)
  }
  return trend
}

/**
 * Units each key of a team spent over a range of days, by billing meter: the
 * usage page's "by key" table (#121). `usage_daily` for the range, plus what
 * this process has counted and not yet written; narrowed to one project or
 * one endpoint meter. A key with no use in the range is absent.
 */
export async function keyUsageTotals(
  teamId: number,
  range: { from: string, to: string, projectId?: number, endpoint?: EndpointMeter },
): Promise<Map<number, Record<BillingMeter, number>>> {
  const totals = new Map<number, Record<BillingMeter, number>>()
  const add = (keyId: number, meter: string, count: number): void => {
    if (!(ENDPOINT_METERS as readonly string[]).includes(meter) || (range.endpoint && meter !== range.endpoint))
      return
    const row = totals.get(keyId) ?? { sessions: 0, requests: 0, geocode_permanent: 0 }
    row[BILLING_METER_OF[meter as EndpointMeter]] += count
    totals.set(keyId, row)
  }
  let query = db.selectFrom('usage_daily')
    .select(['api_key_id', 'meter', 'count'])
    .where('team_id', '=', teamId)
    .where('day', '>=', range.from)
    .where('day', '<=', range.to)
  if (range.projectId !== undefined)
    query = query.where('project_id', '=', range.projectId)
  if (range.endpoint !== undefined)
    query = query.where('meter', '=', range.endpoint)
  const rows = await query.execute() as Array<{ api_key_id: number | string, meter: string, count: number | string }>
  for (const row of rows)
    add(Number(row.api_key_id), String(row.meter), Number(row.count))
  for (const delta of dailyCounter.buffered(`${teamId}:`)) {
    const owner = parseDailyOwner(delta.owner)
    if (!owner || delta.period < range.from || delta.period > range.to)
      continue
    if (range.projectId !== undefined && owner.projectId !== range.projectId)
      continue
    add(owner.keyId, delta.meter, delta.delta)
  }
  for (const [keyId, row] of totals) {
    if (row.sessions + row.requests + row.geocode_permanent === 0)
      totals.delete(keyId)
  }
  return totals
}
