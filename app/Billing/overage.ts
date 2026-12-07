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
 * was used.
 *
 * A subscription that has ended can no longer be metered: Stripe accepts a
 * meter event for it but bills it on no invoice. The closed days it still owes
 * (up to its end date, at least the day it ended on) are billed with
 * `invoiceOverageSlice` instead, at the plan's overage price, and
 * `invoicePendingOverage` puts them on an invoice of their own. Both share the
 * ledger with the meter events, so each day is billed one way, once. Teams without overage (Free) are never reported: they are refused
 * at the allowance instead (#80). Units of internal keys are never counted in
 * the first place (#75).
 */

import type { UsageReporter, UsageReportLedger } from '@stacksjs/payments'
import type { BillingMeter, PlanKey } from './entitlements'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import * as payments from '@stacksjs/payments'
import { databaseUsageReportLedger, findPlan, reportOverageSlice, reportUsage } from '@stacksjs/payments'
import { entitlementsFor } from './entitlements'
import { teamCustomer } from './invoices'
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
   * `invoiced`: the subscription had ended, so the units went on an invoice instead of the meter.
   * `no_customer`: the team has no Stripe customer, so nothing can be billed.
   * `failed`: the report was refused; the next run tries again.
   */
  status: 'reported' | 'invoiced' | 'no_customer' | 'failed'
  error?: string
}

export interface ReportOverageOptions {
  now?: Date
  /** Sends a meter event. @default reportUsage (Stripe) */
  report?: UsageReporter
  /** Which days were reported. @default the database ledger */
  ledger?: UsageReportLedger
  /** Bills a day of an ended subscription as invoice items. @default invoiceOverageSlice (Stripe) */
  invoice?: (slice: any, options: any, ledger: UsageReportLedger) => Promise<{ skipped: boolean, reported: number }>
  /** Puts those items on an invoice. @default invoicePendingOverage (Stripe) */
  invoicePending?: (customer: string, options: any) => Promise<unknown>
}

/** How long after a day ends its counts are final. */
export function settleMs(): number {
  return (Number(config.mapshq.metering.flushSeconds) * 3 + 60) * 1000
}

const dayOf = (date: Date): string => date.toISOString().slice(0, 10)
const monthStart = (date: Date): Date => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))

/**
 * A recently-ended monthly paid subscription for a team currently on Free,
 * so closed-day overage accrued right before cancellation is still billed.
 */
async function recentlyEndedBillable(teamId: number, oldestDay: string): Promise<{ subscriptionId: number, plan: PlanKey, allowance: Record<BillingMeter, number | null>, endedDay: string } | null> {
  const row = await db.selectFrom('subscriptions')
    .select(['id', 'plan', 'provider_status', 'ends_at'])
    .where('owner_type', '=', 'team')
    .where('owner_id', '=', String(teamId))
    .orderBy('id', 'desc')
    .executeTakeFirst() as { id: number | string, plan: string | null, provider_status: string | null, ends_at: string | null } | undefined
  if (!row?.plan || !row.ends_at)
    return null
  const plan = findPlan(row.plan)
  if (!plan || plan.free || Object.keys(plan.overage ?? {}).length === 0)
    return null
  const pricing = plan.pricing?.find(p => p.key === row.plan)
  if ((pricing?.interval ?? 'month') !== 'month')
    return null
  const endedDay = String(row.ends_at).slice(0, 10)
  if (endedDay < oldestDay)
    return null
  const limits = plan.limits as Record<string, number | null> | undefined
  return {
    subscriptionId: Number(row.id),
    plan: plan.key as PlanKey,
    allowance: {
      sessions: typeof limits?.sessions === 'number' ? limits.sessions : null,
      requests: typeof limits?.requests === 'number' ? limits.requests : null,
    },
    endedDay,
  }
}

/** Every closed day's overage not yet reported, reported now. Returns what this run did. */
export async function reportOverage(options: ReportOverageOptions = {}): Promise<OverageDay[]> {
  const now = options.now ?? new Date()
  const ledger = options.ledger ?? databaseUsageReportLedger()
  const report = options.report ?? reportUsage
  const paymentsCompat = payments as Record<string, any>
  const invoice = options.invoice ?? paymentsCompat.invoiceOverageSlice
  const invoicePending = options.invoicePending ?? paymentsCompat.invoicePendingOverage
  const closedBefore = now.getTime() - settleMs()
  const oldest = dayOf(new Date(now.getTime() - STRIPE_LOOKBACK_DAYS * DAY_MS))
  const previousMonth = monthStart(new Date(monthStart(now).getTime() - DAY_MS))

  // Only teams with an entitling subscription, or one that ended inside the
  // lookback (its closed days are still owed), can have overage; skip the
  // rest up front to avoid loading their daily rows and running N+1 queries.
  const [liveRows, endedRows] = await Promise.all([
    db.selectFrom('subscriptions').select(['owner_id'])
      .where('owner_type', '=', 'team')
      .where('provider_status', 'in', ['active', 'trialing', 'past_due'])
      .execute(),
    db.selectFrom('subscriptions').select(['owner_id'])
      .where('owner_type', '=', 'team')
      .where('ends_at', '>=', oldest)
      .execute(),
  ]) as Array<Array<{ owner_id: string | number | null }>>
  const subscribedIds = new Set<number>()
  for (const row of [...liveRows!, ...endedRows!]) {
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
    try {
      const granted = await entitlementsFor(teamId)
      // One of our own apps is never invoiced (#113), not even for a paid plan it has just left.
      if (granted.internal)
        continue
      let subscriptionId = granted.overage ? granted.subscriptionId : null
      let planKey: PlanKey = granted.plan
      let allowance = granted.allowance
      let maxBillableDay: string | null = null
      let ended = false
      if (subscriptionId === null && granted.plan === 'free') {
        const last = await recentlyEndedBillable(teamId, oldest)
        if (!last)
          continue
        subscriptionId = last.subscriptionId
        planKey = last.plan
        allowance = last.allowance
        maxBillableDay = last.endedDay
        ended = true
      }
      if (subscriptionId === null)
        continue
      let customer: string | null | undefined
      let unbillable = false
      for (const meter of BILLING_METERS) {
        const days = meters.get(meter)
        const limit = allowance[meter]
        const terms = planOverage(planKey, meter)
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
          if (maxBillableDay && day > maxBillableDay)
            break
          if (day < oldest)
            continue
          customer ??= await teamCustomer(teamId)
          if (!customer) {
            if (usedThrough > limit) {
              unbillable = true
              done.push({ teamId, meter, day, quantity: 0, status: 'no_customer' })
            }
            continue
          }
          try {
            const slice = {
              customer,
              meter: terms.eventName,
              limit,
              usedBefore,
              usedThrough,
              slice: `mapshq:${teamId}:${meter}:${day}`,
              sliceEnd: new Date(`${day}T23:59:59Z`),
            }
            if (ended) {
              if (typeof invoice !== 'function') {
                log.warn(`[overage] invoiceOverageSlice unavailable in @stacksjs/payments; skipping ended-subscription slice for team ${teamId} ${meter} ${day}`)
                continue
              }
              const result = await invoice(slice, {
                price: terms.priceKey,
                sliceStart: new Date(`${day}T00:00:00Z`),
                description: `MapsHQ ${meter} over the ${planKey} plan's allowance on ${day}`,
                metadata: { team_id: String(teamId), subscription_id: String(subscriptionId), day },
              }, ledger)
              if (!result.skipped)
                done.push({ teamId, meter, day, quantity: result.reported, status: 'invoiced' })
            }
            else {
              const result = await reportOverageSlice(slice, ledger, { report })
              if (!result.skipped)
                done.push({ teamId, meter, day, quantity: result.reported, status: 'reported' })
            }
          }
          catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            log.error(`[overage] reporting team ${teamId} ${meter} for ${day} failed: ${message}`)
            done.push({ teamId, meter, day, quantity: 0, status: 'failed', error: message })
          }
        }
      }
      if (unbillable)
        log.warn(`[overage] team ${teamId} is over its allowance but has no Stripe customer`)
      // Every run, not only one that billed a day: items a crashed run left
      // pending are invoiced by the next.
      if (ended && customer) {
        if (typeof invoicePending !== 'function') {
          log.warn(`[overage] invoicePendingOverage unavailable in @stacksjs/payments; skipping final invoice for team ${teamId}`)
          continue
        }
        try {
          await invoicePending(customer, {
            automaticTax: Boolean(config.mapshq.billing.automaticTax),
            description: `MapsHQ usage over the ${planKey} plan's allowance before the subscription ended`,
            metadata: { team_id: String(teamId), subscription_id: String(subscriptionId) },
          })
        }
        catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          log.error(`[overage] invoicing team ${teamId}'s overage after its subscription ended failed: ${message}`)
        }
      }
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.error(`[overage] team ${teamId} failed during overage scan: ${message}`)
    }
  }
  return done
}
