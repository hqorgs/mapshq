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
import { dailyCounter, ENDPOINT_METERS, usageCounter } from './meter'
import { allowanceOf, quotaPolicy, upgradeUrl } from './policy'

export const BILLING_METERS: readonly BillingMeter[] = ['sessions', 'requests']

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
}

export interface UsageReportBody {
  plan: PlanKey
  status: MapsEntitlements['status']
  period: { key: string, start: string, end: string }
  meters: MeterUsageReport[]
  /** Present with `daily`: one row per day and endpoint meter with any use, oldest first. */
  daily?: DailyUsage[]
  /** The filters the daily series was narrowed to, as given. */
  filters?: { project_id?: string, key_id?: string }
}

export interface UsageReportOptions {
  /** Add the per-day series. */
  daily?: boolean
  /** Narrow the daily series to one project of the team (its id). */
  projectId?: number
  /** Narrow the daily series to one key of the team (its id). */
  keyId?: number
  /** Echoed in the report: the public ids the filters were given as. */
  filters?: { project_id?: string, key_id?: string }
  now?: Date
}

const cache = new Map<string, { value: UsageReportBody, until: number }>()

/** Forget cached reports (tests, and after a plan change made outside the framework). */
export function clearUsageCache(): void {
  cache.clear()
}

/** Whole UTC days of the period gone by, counting today: what the projection divides by. */
function elapsedDays(start: Date, now: Date): number {
  return Math.max(1, Math.ceil((now.getTime() - start.getTime()) / 86_400_000))
}

/** A team's usage this month. */
export async function usageReport(teamId: number, options: UsageReportOptions = {}): Promise<UsageReportBody> {
  const now = options.now ?? new Date()
  const cacheKey = `${teamId}:${options.daily ? 1 : 0}:${options.projectId ?? ''}:${options.keyId ?? ''}:${periodFor('month', now)}`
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
      state: evaluation.state as UsageState,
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
  }
  if (options.daily) {
    body.daily = await dailySeries(teamId, period, options)
    if (options.filters && (options.filters.project_id || options.filters.key_id))
      body.filters = options.filters
  }
  if (ttl > 0 && !options.now)
    cache.set(cacheKey, { value: body, until: Date.now() + ttl })
  return body
}

/** Stored daily rows for the month, plus what this process has not written yet. */
async function dailySeries(teamId: number, period: string, options: UsageReportOptions): Promise<DailyUsage[]> {
  let query = db.selectFrom('usage_daily')
    .select(['day', 'meter', 'project_id', 'api_key_id', 'count'])
    .where('team_id', '=', teamId)
    .where('day', '>=', `${period}-01`)
    .where('day', '<=', `${period}-31`)
  if (options.projectId !== undefined)
    query = query.where('project_id', '=', options.projectId)
  if (options.keyId !== undefined)
    query = query.where('api_key_id', '=', options.keyId)
  const rows = await query.execute() as Array<{ day: string, meter: string, count: number | string }>

  const totals = new Map<string, number>()
  const add = (day: string, meter: string, count: number): void => {
    const key = `${day}|${meter}`
    totals.set(key, (totals.get(key) ?? 0) + count)
  }
  for (const row of rows)
    add(String(row.day), String(row.meter), Number(row.count))
  for (const delta of dailyCounter.buffered(`${teamId}:`)) {
    const [, project, key] = delta.owner.split(':').map(Number)
    if (!delta.period.startsWith(`${period}-`))
      continue
    if (options.projectId !== undefined && project !== options.projectId)
      continue
    if (options.keyId !== undefined && key !== options.keyId)
      continue
    add(delta.period, delta.meter, delta.delta)
  }

  return [...totals]
    .filter(([key, count]) => count > 0 && (ENDPOINT_METERS as readonly string[]).includes(key.split('|')[1]!))
    .map(([key, count]) => {
      const [day, meter] = key.split('|') as [string, EndpointMeter]
      return { day, meter, count }
    })
    .sort((a, b) => a.day.localeCompare(b.day) || ENDPOINT_METERS.indexOf(a.meter) - ENDPOINT_METERS.indexOf(b.meter))
}

/** The same numbers as HQ meter readings, for the HQ service usage route (#109). */
export async function hqMeterReadings(teamId: number): Promise<MeterReading[]> {
  const report = await usageReport(teamId)
  const granted = await entitlementsFor(teamId)
  return report.meters.map(meter => ({ meter: meter.meter, used: meter.used, limit: meter.limit, period: meter.period, policy: quotaPolicy(granted) }))
}
