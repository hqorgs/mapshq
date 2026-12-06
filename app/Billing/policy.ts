/**
 * Quota policy (#80): what a team's plan does once its monthly allowance of a
 * billing meter is spent.
 *
 * - A plan without overage (Free) is a hard cap: the unit that would pass the
 *   allowance plus `config.mapshq.quota.freeGracePercent` is refused with 429
 *   `quota_exceeded` (ADR 0005 sets no grace).
 * - A plan with overage (Pro, Business) is never refused: past the allowance
 *   the request is served, reported as `over`, and billed by #79.
 *
 * Each billing meter is decided on its own: a team out of sessions can still
 * reverse-geocode, because that is a request. A team whose renewal is past
 * due keeps its paid plan, and so its policy, until Stripe gives up (#78).
 */

import type { MeterPolicy } from '@stacksjs/hq/meter'
import type { BillingMeter, MapsEntitlements } from './entitlements'
import { config } from '@stacksjs/config'
import { HARD_REQUEST, OVERAGE } from '@stacksjs/hq/meter'

/** The meter policy a team's plan puts on every billing meter. */
export function quotaPolicy(granted: Pick<MapsEntitlements, 'overage'>): MeterPolicy {
  if (granted.overage)
    return OVERAGE
  const grace = Number(config.mapshq.quota.freeGracePercent)
  return { ...HARD_REQUEST, gracePercent: Number.isFinite(grace) && grace > 0 ? Math.floor(grace) : 0 }
}

/** The monthly allowance of `meter`; `null` is unlimited. */
export function allowanceOf(granted: Pick<MapsEntitlements, 'allowance'>, meter: BillingMeter): number | null {
  return granted.allowance[meter]
}

/** Where a refused team goes to upgrade. */
export function upgradeUrl(): string {
  return String(config.mapshq.quota.upgradeUrl)
}

/** How a plan bills one billing meter past its allowance, from config/saas.ts. */
export interface PlanOverage {
  /** The billing meter event name the overage price is attached to. */
  eventName: string
  priceKey: string
  /** Price per unit past the allowance, in cents (fractions allowed). */
  centsPerUnit: number | null
}

/** The overage terms of `meter` on a plan; `null` on a plan that does not bill past the allowance. */
export function planOverage(planKey: string, meter: BillingMeter): PlanOverage | null {
  type Plan = { key?: string, overage?: Record<string, { meter: string, priceKey: string }>, pricing?: Array<{ key: string, price: number }> }
  const plan = (config.saas as unknown as { plans: Plan[] }).plans.find(p => p.key === planKey)
  const terms = plan?.overage?.[meter]
  if (!terms)
    return null
  const price = plan?.pricing?.find(p => p.key === terms.priceKey)?.price
  return { eventName: terms.meter, priceKey: terms.priceKey, centsPerUnit: typeof price === 'number' ? price : null }
}
