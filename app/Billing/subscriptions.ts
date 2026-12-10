/**
 * Subscriptions (#77): a team moves between Free and the paid plans through
 * the framework's billing package. The team is what a subscription entitles,
 * and it is its own Stripe customer (the `billable` trait on app/Models/Team.ts):
 * its billing details, payment method, invoices and portal are the team's, so
 * a member who pays for two teams never edits one team's from the other. The
 * member who checks out is recorded as the payer (`subscriptions.user_id`).
 * Only owners and billing members get here (`billing.manage` in
 * config/mapshq.ts `teamPermissions`).
 *
 * - Checkout subscribes a team on Free to a paid plan's price (monthly or
 *   yearly), with the plan's overage prices, Stripe Tax and tax id entry.
 * - A plan change that costs more applies now, prorated; one that costs less
 *   applies at the end of the period, so the team keeps what it paid for.
 *   Asking for the current plan again takes back a scheduled downgrade.
 * - Cancelling stops renewal at the period's end; resuming undoes that.
 * - The customer portal manages payment methods, billing details and invoices.
 *
 * Every state-changing call carries an idempotency key: the request's
 * `Idempotency-Key` header when it sends one, so a retried request is
 * answered by Stripe without doing anything twice.
 */

import type { TeamAuthRequest } from '@stacksjs/auth'
import type { PlanKey } from './entitlements'
import { resolveAuthenticatedMembership, resolveAuthenticatedUser } from '@stacksjs/auth'
import { cache } from '@stacksjs/cache'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { HttpError } from '@stacksjs/error-handling'
import { isBillable } from '@stacksjs/orm'
import { cancelPendingPlanChange, changePlan as changeStripePlan, findPlan, invalidateEntitlements, manageBillingPortal, manageSubscription, pendingPlanChange, planCheckout, previewPlanChange, stacksIdempotencyKey } from '@stacksjs/payments'
import { trackProductEvent } from '../Analytics/events'
import Team from '../Models/Team'
import { auditBilling } from '../Support/audit'
import { roleCan } from '../Support/team-permissions'
import { entitlementsFor } from './entitlements'
import { dbTime } from '../Support/dbValues'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }

/** Who is acting on which team's billing. */
export interface BillingActor {
  teamId: number
  userId: number
}

export interface TeamSubscription {
  id: number
  providerId: string
  /** The pricing key: `mapshq_pro_monthly`, `mapshq_business_yearly`... */
  pricingKey: string
  plan: PlanKey
  status: string
  payerId: number | null
  /** Set while the subscription is cancelled at the period's end. */
  endsAt: string | null
}

type Pricing = { key: string, price: number, interval?: 'day' | 'week' | 'month' | 'year', meter?: string, currency?: string }

const PLAN_TIER: Record<PlanKey, number> = { free: 0, pro: 1, business: 2 }

interface PaidPricing { key: string, plan: PlanKey, interval: 'month' | 'year', monthly: number, currency: string }

/** A paid plan's licensed price (`mapshq_pro_monthly`), or null for anything else. */
function findPaidPricing(pricingKey: unknown): PaidPricing | null {
  const key = typeof pricingKey === 'string' ? pricingKey : ''
  const plan = findPlan(key) as { key?: string, free?: boolean, pricing?: Pricing[] } | undefined
  const entry = plan?.pricing?.find(p => p.key === key)
  if (!plan || !entry || entry.meter || plan.free)
    return null
  const interval = entry.interval === 'year' ? 'year' : 'month'
  const months = interval === 'year' ? 12 : 1
  return { key, plan: plan.key as PlanKey, interval, monthly: entry.price / months, currency: (entry.currency ?? 'usd').toLowerCase() }
}

/** A paid plan's licensed price (`mapshq_pro_monthly`), or 422. */
function paidPricing(pricingKey: unknown): PaidPricing {
  const pricing = findPaidPricing(pricingKey)
  if (!pricing)
    throw new HttpError(422, `"${typeof pricingKey === 'string' ? pricingKey : ''}" is not a paid plan price. Use one of: ${paidPricingKeys().join(', ')}.`)
  return pricing
}

/**
 * What a subscription price charges a month, in cents: a yearly price over
 * twelve, 0 for a price that is not a paid plan's licensed price. SLA credits
 * (#197) are a share of this.
 */
export function monthlyChargeCents(pricingKey: string | null | undefined): number {
  return monthlyCharge(pricingKey).cents
}

/** {@link monthlyChargeCents} with the price's currency (`usd` for a price that is not a paid plan's). */
export function monthlyCharge(pricingKey: string | null | undefined): { cents: number, currency: string } {
  const pricing = findPaidPricing(pricingKey)
  return { cents: Math.round(pricing?.monthly ?? 0), currency: pricing?.currency ?? 'usd' }
}

/** Every licensed price of a paid plan. */
export function paidPricingKeys(): string[] {
  type Plan = { free?: boolean, pricing?: Pricing[] }
  return (config.saas as unknown as { plans: Plan[] }).plans
    .filter(plan => !plan.free)
    .flatMap(plan => (plan.pricing ?? []).filter(p => !p.meter).map(p => p.key))
}

/** An absolute URL on this app, for Stripe to send the customer back to. */
export function appUrl(path: string): string {
  const base = String(config.app.url ?? '')
  const origin = new URL(base.startsWith('http') ? base : `https://${base}`).origin
  return `${origin}${path}`
}


/** The signed-in member acting on their current team's billing, or 401/403. */
export async function billingActor(request: TeamAuthRequest): Promise<BillingActor> {
  const user = await resolveAuthenticatedUser(request)
  if (!user)
    throw new HttpError(401, 'Sign in to manage billing.')
  const membership = await resolveAuthenticatedMembership(request)
  if (!membership)
    throw new HttpError(403, 'You must belong to a team to manage billing.')
  if (!roleCan(membership.role, 'billing.manage'))
    throw new HttpError(403, 'Only the team\'s owners and billing members can manage its plan.')
  return { teamId: membership.teamId, userId: Number(user.id) }
}

/** The subscription that entitles the team now, or null on Free. */
export async function teamSubscription(teamId: number): Promise<TeamSubscription | null> {
  const granted = await entitlementsFor(teamId)
  if (granted.subscriptionId === null)
    return null
  const row = await db.selectFrom('subscriptions').selectAll().where('id', '=', granted.subscriptionId).executeTakeFirst() as Record<string, any> | undefined
  if (!row?.provider_id)
    return null
  return {
    id: Number(row.id),
    providerId: String(row.provider_id),
    pricingKey: String(row.plan),
    plan: granted.plan,
    status: String(row.provider_status),
    payerId: row.user_id ? Number(row.user_id) : null,
    endsAt: dbTime(row.ends_at),
  }
}

async function requireSubscription(teamId: number): Promise<TeamSubscription> {
  const subscription = await teamSubscription(teamId)
  if (!subscription)
    throw new HttpError(404, 'This team is on the Free plan: start a checkout to subscribe.')
  return subscription
}

/** The idempotency key for a call: the client's, or one fixed to this request's intent. */
function keyFor(scope: string, given: string | null | undefined, ...parts: Array<string | number>): string | undefined {
  const key = given?.trim()
  if (!key)
    return undefined
  if (key.length > 200)
    throw new HttpError(422, 'The Idempotency-Key header is at most 200 characters.')
  return stacksIdempotencyKey(`mapshq.${scope}`, ...parts, key)
}

/** A hosted checkout subscribing the team to `pricingKey`. */
export async function startCheckout(actor: BillingActor, pricingKey: unknown, idempotencyKey?: string | null): Promise<{ id: string, url: string, expiresAt: Date | null }> {
  const pricing = paidPricing(pricingKey)
  // Owned by this call: if Stripe outlasts the 15 s and another request takes
  // the lock, releasing here leaves that request's lock alone.
  const lock = cache.lock(`mapshq:checkout:${actor.teamId}`, 15)
  if (!await lock.acquire())
    throw new HttpError(409, 'A checkout is already being started for this team; try again in a moment.')
  try {
    if (await teamSubscription(actor.teamId))
      throw new HttpError(409, 'This team already has a paid plan: change the plan instead of checking out again.')
    const [user, team] = await Promise.all([User.find(actor.userId), Team.find(actor.teamId)])
    if (!user)
      throw new HttpError(401, 'Sign in again to subscribe.')
    if (!team)
      throw new HttpError(404, 'This team no longer exists.')
    // The team's own customer, made once; Stripe's receipts go to the member
    // who first checked out until the billing details say otherwise.
    if (!isBillable(team))
      throw new Error('app/Models/Team.ts must declare `traits.billable`: the team is its own Stripe customer.')
    if (!team.stripe_id)
      await team.createOrGetStripeUser({ name: String(team.name), email: user.email ?? undefined, metadata: { team_id: String(actor.teamId) } })
    const session = await planCheckout(team, pricing.key, {
      owner: { type: 'team', id: actor.teamId },
      successUrl: appUrl(`${config.mapshq.billing.returnPath}?checkout=success&session_id={CHECKOUT_SESSION_ID}`),
      cancelUrl: appUrl(`${config.mapshq.billing.returnPath}?checkout=cancelled`),
      automaticTax: Boolean(config.mapshq.billing.automaticTax),
      taxIdCollection: true,
      allowPromotionCodes: true,
      // `user_id` records who pays: the customer is the team's, not a user's.
      metadata: { team_id: String(actor.teamId), plan: pricing.plan, user_id: String(actor.userId) },
      idempotencyKey: keyFor('checkout', idempotencyKey, actor.teamId, pricing.key),
    })
    void trackProductEvent('upgrade_started', { plan: pricing.plan })
    return { id: session.id, url: session.url, expiresAt: session.expiresAt }
  }
  finally {
    await lock.release()
  }
}

export interface PlanChangeResult {
  pricingKey: string
  at: 'now' | 'period_end'
  effectiveAt: Date
  /** A downgrade scheduled earlier was taken back instead. */
  cancelledPending?: boolean
}

/**
 * When a move between two paid prices applies: tier first (pro < business),
 * then interval (month -> year commits upward now; year -> month waits for the
 * period's end so the annual prepayment is kept).
 */
function changeTiming(current: ReturnType<typeof paidPricing>, target: ReturnType<typeof paidPricing>): 'now' | 'period_end' {
  const tierDelta = PLAN_TIER[target.plan] - PLAN_TIER[current.plan]
  const isUpgrade = tierDelta > 0 || (tierDelta === 0 && current.interval === 'month' && target.interval === 'year')
  return isUpgrade ? 'now' : 'period_end'
}

/** What moving to a price would come to, from Stripe's preview of the next invoice (#123). Amounts in minor units. */
export interface PlanChangePreviewBody {
  plan: string
  at: 'now' | 'period_end'
  effective_at: string
  invoice_at: string
  currency: string
  prorated: number
  total: number
  amount_due: number
  lines: Array<{ description: string | null, amount: number, proration: boolean }>
}

/** Preview `changePlan` for the same price: the same timing, Stripe's amounts, nothing changed. */
export async function previewChange(actor: BillingActor, pricingKey: unknown): Promise<PlanChangePreviewBody> {
  const target = paidPricing(pricingKey)
  const subscription = await requireSubscription(actor.teamId)
  if (target.key === subscription.pricingKey)
    throw new HttpError(409, `The team is already on ${target.key}.`)
  const at = changeTiming(paidPricing(subscription.pricingKey), target)
  const preview = await previewPlanChange(subscription.providerId, target.key, { at })
  return {
    plan: target.key,
    at,
    effective_at: preview.effectiveAt.toISOString(),
    invoice_at: preview.invoiceAt.toISOString(),
    currency: preview.currency,
    prorated: preview.prorated,
    total: preview.total,
    amount_due: preview.amountDue,
    lines: preview.lines,
  }
}

/** Move the team to `pricingKey`: an upgrade now, a downgrade at the period's end. */
export async function changePlan(actor: BillingActor, pricingKey: unknown, idempotencyKey?: string | null): Promise<PlanChangeResult> {
  const target = paidPricing(pricingKey)
  const subscription = await requireSubscription(actor.teamId)
  if (target.key === subscription.pricingKey) {
    if (await cancelPendingPlanChange(subscription.providerId, { idempotencyKey: keyFor('plan.keep', idempotencyKey, actor.teamId, target.key) })) {
      await auditBilling('billing.plan_change_cancelled', actor.teamId, `Kept the ${target.plan} plan, cancelling a scheduled change`, { properties: { price: target.key } })
      return { pricingKey: target.key, at: 'now', effectiveAt: new Date(), cancelledPending: true }
    }
    throw new HttpError(409, `The team is already on ${target.key}.`)
  }
  const at = changeTiming(paidPricing(subscription.pricingKey), target)
  const change = await changeStripePlan(subscription.providerId, target.key, { at, idempotencyKey: keyFor('plan', idempotencyKey, actor.teamId, target.key, at) })
  invalidateEntitlements({ type: 'team', id: actor.teamId })
  await auditBilling('billing.plan_change_requested', actor.teamId, at === 'now' ? `Changed the plan to ${target.plan}` : `Scheduled a change to ${target.plan} at the period's end`, {
    properties: { at, effective_at: change.effectiveAt.toISOString() },
    changes: { price: { from: subscription.pricingKey, to: target.key } },
  })
  return { pricingKey: target.key, at, effectiveAt: change.effectiveAt }
}

/** Stop renewing: the plan lasts until the period ends. */
export async function cancelSubscription(actor: BillingActor): Promise<{ endsAt: string | null }> {
  const subscription = await requireSubscription(actor.teamId)
  await manageSubscription.cancelAtPeriodEnd(subscription.providerId)
  const endsAt = (await teamSubscription(actor.teamId))?.endsAt ?? null
  await auditBilling('billing.cancelled', actor.teamId, `Cancelled the ${subscription.plan} plan at the period's end`, { properties: { price: subscription.pricingKey, ends_at: endsAt } })
  return { endsAt }
}

/** Undo a cancellation before the period ends. */
export async function resumeSubscription(actor: BillingActor): Promise<void> {
  const subscription = await requireSubscription(actor.teamId)
  if (!subscription.endsAt)
    throw new HttpError(409, 'The subscription is not cancelled.')
  await manageSubscription.resume(subscription.providerId)
  await auditBilling('billing.resumed', actor.teamId, `Resumed the ${subscription.plan} plan`, { properties: { price: subscription.pricingKey } })
}

/** A one-time link into the team's Stripe customer portal. */
export async function billingPortal(actor: BillingActor): Promise<{ url: string }> {
  // The team's own customer only: never the member's, which other teams may share.
  const { teamCustomer } = await import('./invoices')
  const stripeId = await teamCustomer(actor.teamId)
  if (!stripeId)
    throw new HttpError(404, 'This team has no billing account yet: subscribe to a plan first.')
  const session = await manageBillingPortal.createSession(stripeId, { returnUrl: appUrl(String(config.mapshq.billing.returnPath)) })
  return { url: session.url }
}

/** Where the team's billing stands: for the billing page (#123) and scripts. */
export async function billingStatus(teamId: number): Promise<{ plan: PlanKey, status: string, pricingKey: string | null, endsAt: string | null, pendingChange: { pricingKey: string | null, at: Date } | null, prices: string[] }> {
  const granted = await entitlementsFor(teamId)
  const subscription = await teamSubscription(teamId)
  return {
    plan: granted.plan,
    status: granted.status,
    pricingKey: subscription?.pricingKey ?? null,
    endsAt: subscription?.endsAt ?? null,
    pendingChange: subscription ? await pendingPlanChange(subscription.providerId) : null,
    prices: paidPricingKeys(),
  }
}
