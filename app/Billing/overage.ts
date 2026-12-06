/**
 * Overage billing (#79): units a paid team uses past its plan's monthly
 * allowance are reported to Stripe as meter events on the plan's overage
 * meter (`config/saas.ts` `overage[meter].meter`), which Stripe prices with
 * the plan's overage price and totals onto the next invoice.
 *
 * Reporting goes by closed UTC days. For each day of the current and the
 * previous month, a team's units on each billing meter are summed from
 * `usage_daily` (whose rows sum to the monthly counters the quota reads), and
 * the framework's `reportOverageSlice` reports the units past the allowance
 * that accrued that day: `max(0, through - limit) - max(0, before - limit)`.
 * A day is reported once (the `payment_usage_reports` ledger) and its meter
 * event identifier is the day too, so a run that crashed half way, or two
 * runs at once, bill nothing twice.
 *
 * A day is closed once it ended three flush intervals
 * (`metering.flushSeconds`) and a minute ago: longer than any process holds
 * unwritten units. Today's units are reported tomorrow.
 *
 * The allowance is a calendar month (UTC), as the counters are; each unit past
 * it is billed once, on the Stripe invoice whose period contains the day it
 * was used. Teams without overage (Free) are never reported: they are refused
 * at the allowance instead (#80). Units of internal keys are never counted in
 * the first place (#75).
 */

import type { UsageReporter, UsageReportLedger } from '@stacksjs/payments'
import type { BillingMeter } from './entitlements'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { databaseUsageReportLedger, reportOverageSlice, reportUsage } from '@stacksjs/payments'
import { entitlementsFor } from './entitlements'
import { BILLING_METER_OF } from './meter'
import { planOverage } from './policy'
import { BILLING_METERS } from './usage'

const DAY_MS = 86_400_000
/** Stripe accepts meter events up to 35 days old; a day older than this is no longer reported. */
const STRIPE_LOOKBACK_DAYS = 34

export interface OverageDay {
  teamId: number
  meter: BillingMeter
  /** `YYYY-MM-DD`, UTC. */
  day: string
  /** Units past the allowance reported for the day; 0 when the day stayed within it. */
  quantity: number
  /**
   * `reported`: sent now (quantity may be 0, recorded so the day is not read again).
   * `no_customer`: the subscription's payer has no Stripe customer, so nothing can be billed.
   * `failed`: the report was refused; the next run tries again.
   */
  status: 'reported' | 'no_customer' | 'failed'
  error?: string
}

export interface ReportOverageOptions {
  now?: Date
  /** Sends a meter event. @default reportUsage (Stripe) */
  report?: UsageReporter
  /** Which days were reported. @default the database ledger */
  ledger?: UsageReportLedger
}

/** How long after a day ends its counts are final. */
export function settleMs(): number {
  return (Number(config.mapshq.metering.flushSeconds) * 3 + 60) * 1000
}

const dayOf = (date: Date): string => date.toISOString().slice(0, 10)
const monthStart = (date: Date): Date => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))

/** The Stripe customer that pays for a subscription, or null when its payer has none. */
async function customerOf(subscriptionId: number): Promise<string | null> {
  const row = await db.selectFrom('subscriptions')
    .innerJoin('users', 'users.id', '=', 'subscriptions.user_id')
    .select(['users.stripe_id as stripe_id'])
    .where('subscriptions.id', '=', subscriptionId)
    .executeTakeFirst() as { stripe_id: string | null } | undefined
  return row?.stripe_id ? String(row.stripe_id) : null
}

/** Every closed day's overage not yet reported, reported now. Returns what this run did. */
export async function reportOverage(options: ReportOverageOptions = {}): Promise<OverageDay[]> {
  const now = options.now ?? new Date()
  const ledger = options.ledger ?? databaseUsageReportLedger()
  const report = options.report ?? reportUsage
  const closedBefore = now.getTime() - settleMs()
  const oldest = dayOf(new Date(now.getTime() - STRIPE_LOOKBACK_DAYS * DAY_MS))
  const previousMonth = monthStart(new Date(monthStart(now).getTime() - DAY_MS))

  // Only teams with an entitling subscription can have overage; skip Free
  // teams up front to avoid loading their daily rows and running N+1 queries.
  const subRows = await db.selectFrom('subscriptions').select(['owner_id'])
    .where('owner_type', '=', 'team')
    .where('provider_status', 'in', ['active', 'trialing', 'past_due'])
    .execute() as Array<{ owner_id: string | number | null }>
  const subscribedIds = new Set<number>()
  for (const row of subRows) {
    const id = Number(row.owner_id)
    if (Number.isInteger(id) && id > 0)
      subscribedIds.add(id)
  }
  if (subscribedIds.size === 0)
    return []

  // Units per team, billing meter and day, from the first day of last month.
  let dailyQuery = db.selectFrom('usage_daily').select(['team_id', 'meter', 'day', 'count'])
    .where('day', '>=', dayOf(previousMonth))
    .where('day', '<=', dayOf(now))
  if (subscribedIds.size <= 500)
    dailyQuery = dailyQuery.where('team_id', 'in', [...subscribedIds])
  const rows = await dailyQuery.execute() as Array<{ team_id: number | string, meter: keyof typeof BILLING_METER_OF, day: string, count: number | string }>
  const byTeam = new Map<number, Map<BillingMeter, Map<string, number>>>()
  for (const row of rows) {
    const teamId = Number(row.team_id)
    if (!subscribedIds.has(teamId))
      continue
    const meter = BILLING_METER_OF[row.meter]
    if (!meter)
      continue
    const meters = byTeam.get(teamId) ?? new Map<BillingMeter, Map<string, number>>()
    byTeam.set(teamId, meters)
    const days = meters.get(meter) ?? new Map<string, number>()
    meters.set(meter, days)
    const day = String(row.day).slice(0, 10)
    days.set(day, (days.get(day) ?? 0) + Number(row.count))
  }

  const done: OverageDay[] = []
  for (const [teamId, meters] of byTeam) {
    const granted = await entitlementsFor(teamId)
    if (!granted.overage || granted.subscriptionId === null)
      continue
    let customer: string | null | undefined
    let unbillable = false
    for (const meter of BILLING_METERS) {
      const days = meters.get(meter)
      const limit = granted.allowance[meter]
      const terms = planOverage(granted.plan, meter)
      if (!days || limit === null || !terms)
        continue
      // Each month is its own allowance: the running total starts again on the 1st.
      let month = ''
      let usedThrough = 0
      for (const day of [...days.keys()].sort()) {
        if (day.slice(0, 7) !== month) {
          month = day.slice(0, 7)
          usedThrough = 0
        }
        const usedBefore = usedThrough
        usedThrough += days.get(day)!
        if (Date.parse(`${day}T00:00:00Z`) + DAY_MS > closedBefore)
          break
        if (day < oldest)
          continue
        customer ??= await customerOf(granted.subscriptionId)
        if (!customer) {
          if (usedThrough > limit) {
            unbillable = true
            done.push({ teamId, meter, day, quantity: 0, status: 'no_customer' })
          }
          continue
        }
        try {
          const result = await reportOverageSlice({
            customer,
            meter: terms.eventName,
            limit,
            usedBefore,
            usedThrough,
            slice: `mapshq:${teamId}:${meter}:${day}`,
            sliceEnd: new Date(`${day}T23:59:59Z`),
          }, ledger, { report })
          if (!result.skipped)
            done.push({ teamId, meter, day, quantity: result.reported, status: 'reported' })
        }
        catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          log.error(`[overage] reporting team ${teamId} ${meter} for ${day} failed: ${message}`)
          done.push({ teamId, meter, day, quantity: 0, status: 'failed', error: message })
        }
      }
    }
    if (unbillable)
      log.warn(`[overage] team ${teamId} is over its allowance but its subscription's payer has no Stripe customer`)
  }
  return done
}
