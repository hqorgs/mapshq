import type { NotificationPayload } from '@stacksjs/notifications'
import type { PlanKey } from '../Billing/entitlements'
import { config } from '@stacksjs/config'

/**
 * The billing emails a team's owners and billing members receive (#105):
 * the subscription starting, its plan changing, a cancellation being
 * scheduled, taken back or taking effect, a failed payment recovering, and
 * each paid invoice. A failed payment has its own (PaymentFailed.ts), and so
 * does the end of a subscription Stripe cancelled after its retries.
 */
export type BillingChange
  = | { kind: 'started', plan: PlanKey }
    | { kind: 'plan_changed', from: PlanKey, to: PlanKey }
    | { kind: 'cancellation_scheduled', plan: PlanKey, endsAt: Date }
    | { kind: 'cancellation_withdrawn', plan: PlanKey }
    | { kind: 'cancelled', plan: PlanKey }
    | { kind: 'payment_recovered', plan: PlanKey, amount: number, currency: string }

export interface InvoiceFacts {
  /** Stripe's invoice number, e.g. `ABCD-0012`; null for a draft that never had one. */
  number: string | null
  /** Amount paid, in the currency's minor unit. */
  amount: number
  currency: string
  /** When it was paid. */
  paidAt: Date
}

const day = (date: Date): string => date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const money = (minor: number, currency: string): string => (minor / 100).toLocaleString('en-US', { style: 'currency', currency: currency.toUpperCase() })
export const planName = (plan: PlanKey): string => plan.charAt(0).toUpperCase() + plan.slice(1)
const billingUrl = (): string => String(config.mapshq.quota.billingUrl)

export function billingChanged(change: BillingChange): NotificationPayload {
  const action = { url: billingUrl(), label: 'Open billing' }
  switch (change.kind) {
    case 'started':
      return {
        subject: `Your team is on MapsHQ ${planName(change.plan)}`,
        body: [`Thanks for subscribing. Your team's API keys now have the ${planName(change.plan)} plan's monthly allowance, and usage past it is billed at the plan's overage rates.`, 'Invoices, payment methods and plan changes are on the billing page.'].join('\n\n'),
        action,
        data: { kind: change.kind, plan: change.plan },
      }
    case 'plan_changed': {
      const up = ['free', 'pro', 'business'].indexOf(change.to) > ['free', 'pro', 'business'].indexOf(change.from)
      return {
        subject: `Your MapsHQ plan changed to ${planName(change.to)}`,
        body: [`Your team moved from ${planName(change.from)} to ${planName(change.to)}.`, up ? 'The new allowance applies now; this period is prorated on your next invoice.' : 'The new allowance applies from now on.'].join('\n\n'),
        action,
        data: { kind: change.kind, from: change.from, to: change.to },
      }
    }
    case 'cancellation_scheduled':
      return {
        subject: `Your MapsHQ ${planName(change.plan)} plan ends on ${day(change.endsAt)}`,
        body: [`Your subscription was cancelled. ${planName(change.plan)} keeps working until ${day(change.endsAt)}; after that your team is on the Free plan and its limits apply to every API key.`, 'Changed your mind? Resume the subscription on the billing page before then.'].join('\n\n'),
        action: { url: billingUrl(), label: 'Resume subscription' },
        data: { kind: change.kind, plan: change.plan, endsAt: change.endsAt.toISOString() },
      }
    case 'cancellation_withdrawn':
      return {
        subject: `Your MapsHQ ${planName(change.plan)} plan continues`,
        body: `The cancellation was taken back. ${planName(change.plan)} renews as usual.`,
        action,
        data: { kind: change.kind, plan: change.plan },
      }
    case 'cancelled':
      return {
        subject: `Your MapsHQ ${planName(change.plan)} plan has ended`,
        body: [`Your team is now on the Free plan, and its limits apply to every API key.`, `Subscribe again on the billing page to restore ${planName(change.plan)}.`].join('\n\n'),
        action: { url: billingUrl(), label: 'Choose a plan' },
        data: { kind: change.kind, plan: change.plan },
      }
    case 'payment_recovered':
      return {
        subject: `Payment received: MapsHQ ${planName(change.plan)} continues`,
        body: `We collected ${money(change.amount, change.currency)} for your team's ${planName(change.plan)} plan. Nothing more is needed.`,
        action,
        data: { kind: change.kind, plan: change.plan, amount: change.amount, currency: change.currency },
      }
  }
}

/** A paid invoice, linked to the billing page where it can be downloaded (#105, #123). */
export function invoiceAvailable(facts: InvoiceFacts): NotificationPayload {
  const label = facts.number ? `invoice ${facts.number}` : 'invoice'
  return {
    subject: `Your MapsHQ ${label} for ${money(facts.amount, facts.currency)}`,
    body: `We received ${money(facts.amount, facts.currency)} on ${day(facts.paidAt)}. The ${label} is on the billing page, ready to download.`,
    action: { url: billingUrl(), label: 'View invoices' },
    data: { number: facts.number, amount: facts.amount, currency: facts.currency, paidAt: facts.paidAt.toISOString() },
  }
}
