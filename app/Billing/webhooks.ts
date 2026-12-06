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
 *   billing members on the first failure and when Stripe stops retrying.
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

  onInvoice({ paymentFailed: handlePaymentFailed })
}
