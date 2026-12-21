import type { NotificationPayload } from '@stacksjs/notifications'
import type { PlanKey } from '../Billing/entitlements'
import { config } from '@stacksjs/config'

/** What the payment-failure email says (#78). */
export interface PaymentFailedFacts {
  plan: PlanKey
  /** Amount due, in the currency's minor unit. */
  amountDue: number
  currency: string
  /** When Stripe tries the card again; null when it has stopped trying. */
  nextAttempt: Date | null
}

const day = (date: Date): string => date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const money = (minor: number, currency: string): string => (minor / 100).toLocaleString('en-US', { style: 'currency', currency: currency.toUpperCase() })

/**
 * A renewal payment failed. While Stripe retries, the team keeps its plan
 * (`pastDueEntitles`); once it stops, the team is on Free. Either way the fix
 * is the same: update the payment method in the billing portal.
 */
export function paymentFailed(facts: PaymentFailedFacts): NotificationPayload {
  const planName = facts.plan.charAt(0).toUpperCase() + facts.plan.slice(1)
  const amount = money(facts.amountDue, facts.currency)
  const paragraphs = [`We could not collect ${amount} for your team's MapsHQ ${planName} plan.`]
  paragraphs.push(facts.nextAttempt
    ? `Your plan keeps working while we retry. The next attempt is on ${day(facts.nextAttempt)}. Updating your payment method now avoids any interruption.`
    : `We have stopped retrying, so your team is now on the Free plan and its limits apply to every API key. Update your payment method and subscribe again to restore ${planName}.`)
  return {
    subject: facts.nextAttempt ? `Action needed: your MapsHQ payment failed` : `Your MapsHQ ${planName} plan ended: the payment did not go through`,
    body: paragraphs.join('\n\n'),
    action: { url: String(config.mapshq.quota.billingUrl), label: 'Update payment method' },
    data: { ...facts, nextAttempt: facts.nextAttempt?.toISOString() ?? null },
  }
}
