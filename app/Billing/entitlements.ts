/**
 * What a team's plan allows (#76): the one way MapsHQ reads a plan number.
 *
 * Plans live in `config/saas.ts`; the framework's `entitlements()`
 * (stacksjs/stacks#3561) picks the team's entitling subscription, or the Free
 * plan without one, and caches the answer per team (a subscription change made
 * through the framework invalidates it at once, #78). This turns it into the
 * shape the rate limiter (#74), quotas (#80), overage billing (#79) and the
 * usage endpoint (#83) read, so a limit changed in the config changes
 * enforcement everywhere.
 */

import { entitlements } from '@stacksjs/payments'

/** The plan keys customers see in `GET /v1/usage`. Part of the API: never renamed. */
export type PlanKey = 'free' | 'pro' | 'business'

/** The billing units: typeahead sessions and every other request. */
export type BillingMeter = 'sessions' | 'requests'

export interface MapsEntitlements {
  plan: PlanKey
  /**
   * `free` is a team with no subscription; `active` and `trialing` come from
   * Stripe, and `past_due` is a paid plan whose renewal is being retried: it
   * keeps its limits until Stripe gives up (#78).
   */
  status: 'active' | 'trialing' | 'past_due' | 'free'
  /** Included per billing period; `null` is unlimited. */
  allowance: Record<BillingMeter, number | null>
  /** Requests per second for each API key. */
  ratePerSecond: number
  /** Team members, owners included. `null` is unlimited. */
  seats: number | null
  /** Paid plans bill usage past the allowance; Free stops at it. */
  overage: boolean
  /** Paid plans may hide the "Powered by MapsHQ" badge; Free must show it. */
  unbranded: boolean
  periodStart: Date | null
  periodEnd: Date | null
  /** The entitling subscription's row id; `null` on Free. Overage is billed to its customer (#79). */
  subscriptionId: number | null
}

/** A config/saas.ts plan without a limit the API depends on is a deploy-time mistake, not a free pass. */
export class PlanConfigError extends Error {
  override readonly name = 'PlanConfigError'
}

function required(limits: Record<string, number | null>, plan: string, name: string): number {
  const value = limits[name]
  if (typeof value !== 'number')
    throw new PlanConfigError(`config/saas.ts: plan "${plan}" needs a numeric "${name}" limit.`)
  return value
}

/** The entitlements of a team, typed. A team with no subscription is on Free. */
export async function entitlementsFor(team: { id: number | string } | number | string): Promise<MapsEntitlements> {
  const id = typeof team === 'object' ? team.id : team
  const granted = await entitlements({ type: 'team', id })
  if (!granted.plan || !granted.planKey)
    throw new PlanConfigError('config/saas.ts has no plan marked free, so a team without a subscription has no plan.')
  const plan = granted.planKey as PlanKey
  const limits = granted.limits
  return {
    plan,
    status: granted.status === 'none' ? 'free' : granted.status,
    allowance: {
      sessions: limits.sessions === null ? null : required(limits, plan, 'sessions'),
      requests: limits.requests === null ? null : required(limits, plan, 'requests'),
    },
    ratePerSecond: required(limits, plan, 'ratePerSecond'),
    seats: limits.seats === null ? null : required(limits, plan, 'seats'),
    overage: Object.keys(granted.plan.overage ?? {}).length > 0,
    unbranded: granted.features.includes('unbranded'),
    periodStart: granted.periodStart,
    periodEnd: granted.periodEnd,
    subscriptionId: granted.subscriptionId,
  }
}
