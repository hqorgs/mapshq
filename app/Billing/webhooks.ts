/**
 * What MapsHQ does with Stripe's billing webhooks (#78), on top of the
 * framework, which verifies each delivery at `POST /webhooks/payments`,
 * ignores repeats, and writes the subscription's current state to its row
 * (`syncStripeSubscription`) before these run:
 *
 * - every created or changed subscription row: drop the team's cached
 *   entitlements and emit `subscription:updated` (mail #105, customer
 *   webhooks #86);
 * - a failed renewal: emit `payment:failed` and email the team's owners and
 *   billing members on the first failure and when Stripe stops retrying;
 * - a subscription starting, changing plan, or a cancellation being
 *   scheduled, taken back or taking effect, and a paid invoice (a failed one
 *   recovering among them): email the owners and billing members who keep
 *   that notice on (#105).
 *
 * Dunning is Stripe's: while it retries a failed renewal the subscription is
 * `past_due` and the team keeps its plan (`pastDueEntitles` in
 * config/saas.ts); when its retries run out (Billing settings, "Manage failed
 * payments") it cancels the subscription and the team is on Free, its keys
 * working within Free's limits.
 *
 * A handler that throws fails the delivery, so Stripe retries it.
 */

import type Stripe from 'stripe'
import type { PlanKey } from './entitlements'
import { db } from '@stacksjs/database'
import { dispatchAsync } from '@stacksjs/events'
import { log } from '@stacksjs/logging'
import { notify } from '@stacksjs/notifications'
import { findPlan, invalidateEntitlements, onInvoice, onSubscriptionSynced, subscriptionIdOfEvent } from '@stacksjs/payments'
import type { BillingChange } from '../Notifications/BillingChanged'
import type { TeamNotice } from '../Support/team-notices'
import { billingChanged, invoiceAvailable } from '../Notifications/BillingChanged'
import { paymentFailed } from '../Notifications/PaymentFailed'
import { auditBilling } from '../Support/audit'
import { noticeRecipients } from '../Support/team-notices'
import { clearUsageCache } from './usage'

let registered = false

const planOf = (pricingKey: string | null): PlanKey | null => {
  const plan = pricingKey ? findPlan(pricingKey) as { key?: string } | undefined : undefined
  return (plan?.key as PlanKey | undefined) ?? null
}

/** The team a Stripe subscription entitles, from its row. */
async function teamOfSubscription(providerId: string): Promise<{ teamId: number, pricingKey: string | null } | null> {
  const row = await db.selectFrom('subscriptions').select(['owner_type', 'owner_id', 'plan']).where('provider_id', '=', providerId).executeTakeFirst() as { owner_type: string | null, owner_id: string | null, plan: string | null } | undefined
  if (!row || row.owner_type !== 'team' || !row.owner_id)
    return null
  return { teamId: Number(row.owner_id), pricingKey: row.plan }
}

/** Email a team's owners and the billing members who want it that a renewal failed. */
export async function handlePaymentFailed(event: Stripe.Event): Promise<void> {
  const providerId = subscriptionIdOfEvent(event)
  const team = providerId ? await teamOfSubscription(providerId) : null
  if (!team)
    return
  const invoice = event.data.object as unknown as { id?: string, amount_due?: number, currency?: string, attempt_count?: number, next_payment_attempt?: number | null }
  const nextAttempt = invoice.next_payment_attempt ? new Date(invoice.next_payment_attempt * 1000) : null
  await dispatchAsync('payment:failed', { teamId: team.teamId, subscription: providerId!, invoiceId: invoice.id ?? null, attempt: Number(invoice.attempt_count ?? 1), nextAttempt: nextAttempt?.toISOString() ?? null })

  // The first failure, and the last: not every retry in between.
  if (Number(invoice.attempt_count ?? 1) > 1 && nextAttempt)
    return
  const payload = paymentFailed({ plan: planOf(team.pricingKey) ?? 'pro', amountDue: Number(invoice.amount_due ?? 0), currency: String(invoice.currency ?? 'usd'), nextAttempt })
  for (const recipient of await noticeRecipients(team.teamId, 'payment_failed')) {
    const results = await notify({ userId: recipient.userId, email: recipient.email }, payload, ['email'], { ignorePreferences: true })
    if (!results.some(r => r.success))
      log.warn(`[billing] payment-failure mail to a member of team ${team.teamId} failed`)
  }
}

type Synced = Parameters<Parameters<typeof onSubscriptionSynced>[0]>[0]

/** Email `payload` to the team's members who keep `notice` on. Never throws: the webhook has already done its work. */
async function mailTeam(teamId: number, notice: TeamNotice, payload: ReturnType<typeof billingChanged>): Promise<void> {
  try {
    for (const recipient of await noticeRecipients(teamId, notice)) {
      const results = await notify({ userId: recipient.userId, email: recipient.email }, payload, ['email'], { ignorePreferences: true })
      if (!results.some(r => r.success))
        log.warn(`[billing] ${notice} mail to a member of team ${teamId} failed`)
    }
  }
  catch (error) {
    log.warn(`[billing] ${notice} mail for team ${teamId} failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Statuses a subscription is in while it entitles the team to its plan. */
const LIVE = new Set(['active', 'trialing'])

/**
 * What a sync means for the team's members, if anything worth an email
 * (#105). A subscription Stripe cancelled after failed retries is not one:
 * the last payment-failure email already said the plan ended.
 */
export function billingChangeOf(synced: Pick<Synced, 'status' | 'plan' | 'endsAt' | 'previous'>): BillingChange | null {
  const plan = planOf(synced.plan)
  const previous = synced.previous
  if (!plan || plan === 'free')
    return null
  if (!previous)
    return LIVE.has(synced.status) ? { kind: 'started', plan } : null
  const before = planOf(previous.plan)
  if (synced.status === 'canceled' && previous.status !== 'canceled')
    return previous.status === 'past_due' || previous.status === 'unpaid' ? null : { kind: 'cancelled', plan }
  if (!LIVE.has(synced.status))
    return null
  if (!LIVE.has(previous.status))
    return previous.status === 'incomplete' ? { kind: 'started', plan } : null
  if (before && before !== plan)
    return { kind: 'plan_changed', from: before, to: plan }
  if (synced.endsAt && !previous.endsAt)
    return { kind: 'cancellation_scheduled', plan, endsAt: synced.endsAt }
  if (!synced.endsAt && previous.endsAt)
    return { kind: 'cancellation_withdrawn', plan }
  return null
}

/**
 * A paid invoice: emailed to the members who keep invoices on, and when it
 * paid a renewal that had failed before, a note that the plan continues.
 */
export async function handleInvoicePaid(event: Stripe.Event): Promise<void> {
  const providerId = subscriptionIdOfEvent(event)
  const team = providerId ? await teamOfSubscription(providerId) : null
  if (!team)
    return
  const invoice = event.data.object as unknown as { number?: string | null, amount_paid?: number, currency?: string, attempt_count?: number, status_transitions?: { paid_at?: number | null } }
  const amount = Number(invoice.amount_paid ?? 0)
  if (!(amount > 0))
    return
  const currency = String(invoice.currency ?? 'usd')
  const paidAt = invoice.status_transitions?.paid_at ? new Date(invoice.status_transitions.paid_at * 1000) : new Date()
  const plan = planOf(team.pricingKey)
  if (plan && plan !== 'free' && Number(invoice.attempt_count ?? 1) > 1)
    await mailTeam(team.teamId, 'billing_changes', billingChanged({ kind: 'payment_recovered', plan, amount, currency }))
  await mailTeam(team.teamId, 'invoices', invoiceAvailable({ number: invoice.number ?? null, amount, currency, paidAt }))
}

/**
 * File what Stripe changed in the team's audit log (#85), by `system`: the
 * subscription starting, its plan or its status changing. A sync that changed
 * neither (a repeat, a renewal) files nothing.
 */
async function auditSubscription(teamId: number, synced: Synced): Promise<void> {
  const plan = planOf(synced.plan)
  const previous = synced.previous
  const properties = { subscription: synced.providerId, price: synced.plan, status: synced.status }
  if (!previous) {
    await auditBilling('subscription.started', teamId, `Subscribed to ${plan ?? synced.plan}`, { properties, system: true })
    return
  }
  const changes: Record<string, { from: unknown, to: unknown }> = {}
  if (previous.plan !== synced.plan)
    changes.price = { from: previous.plan, to: synced.plan }
  if (previous.status !== synced.status)
    changes.status = { from: previous.status, to: synced.status }
  if (changes.price)
    await auditBilling('subscription.plan_changed', teamId, `The plan changed to ${plan ?? synced.plan}`, { properties, changes, system: true })
  else if (changes.status)
    await auditBilling('subscription.status_changed', teamId, `The subscription is now ${synced.status}`, { properties, changes, system: true })
}

/** Register MapsHQ's billing webhook handlers, once per process. */
export function registerBillingWebhooks(): void {
  if (registered)
    return
  registered = true

  onSubscriptionSynced(async (synced) => {
    if (synced.owner?.type !== 'team')
      return
    const teamId = Number(synced.owner.id)
    invalidateEntitlements({ type: 'team', id: teamId })
    clearUsageCache()
    await auditSubscription(teamId, synced)
    const change = billingChangeOf(synced)
    if (change)
      await mailTeam(teamId, 'billing_changes', billingChanged(change))
    await dispatchAsync('subscription:updated', {
      teamId,
      subscription: synced.providerId,
      status: synced.status,
      plan: planOf(synced.plan),
      previousStatus: synced.previous?.status ?? null,
      previousPlan: planOf(synced.previous?.plan ?? null),
      endsAt: synced.endsAt?.toISOString() ?? null,
    })
  })

  onInvoice({ paymentFailed: handlePaymentFailed, paid: handleInvoicePaid })
}
