/**
 * Invoices (#82): a team's past invoices and what the next one will come to,
 * for the dashboard's billing page (#123) and scripts.
 *
 * Invoices belong to the Stripe customer that pays for the team: the payer of
 * its latest subscription, current or ended, so a team that went back to Free
 * still sees what it paid. Stripe renders each invoice (hosted page and PDF)
 * with the account's legal details, tax ids and Stripe Tax lines; receipts are
 * Stripe's emails (DEPLOY.md, Stripe section).
 *
 * The upcoming invoice is Stripe's preview of the subscription's next
 * invoice, which already holds the overage reported so far (#79 reports each
 * closed day), plus MapsHQ's own projection of overage to the period's end at
 * this month's rate: Stripe cannot know units not used yet.
 */

import type { BillingMeter, PlanKey } from './entitlements'
import type { BillingActor } from './subscriptions'
import { db } from '@stacksjs/database'
import { HttpError } from '@stacksjs/error-handling'
import { findPlan, listInvoices, upcomingUsageCharges } from '@stacksjs/payments'
import { planOverage } from './policy'
import { teamSubscription } from './subscriptions'
import { usageReport } from './usage'

/** The Stripe customer that pays, or paid, for the team; null when it never subscribed. */
export async function teamCustomer(teamId: number): Promise<string | null> {
  const row = await db.selectFrom('subscriptions')
    .innerJoin('users', 'users.id', '=', 'subscriptions.user_id')
    .select(['users.stripe_id as stripe_id'])
    .where('subscriptions.owner_type', '=', 'team')
    .where('subscriptions.owner_id', '=', String(teamId))
    .where('users.stripe_id', 'is not', null)
    .orderBy('subscriptions.id', 'desc')
    .executeTakeFirst() as { stripe_id: string | null } | undefined
  return row?.stripe_id ? String(row.stripe_id) : null
}

export interface InvoicePage {
  data: Array<{
    id: string
    number: string | null
    status: string | null
    created: string
    period_start: string | null
    period_end: string | null
    currency: string
    subtotal: number
    tax: number
    total: number
    amount_due: number
    amount_paid: number
    hosted_invoice_url: string | null
    invoice_pdf: string | null
  }>
  has_more: boolean
}

const iso = (date: Date | null): string | null => date ? date.toISOString() : null

/** The team's invoices, newest first; pass the last id as `startingAfter` for the next page. */
export async function teamInvoices(actor: BillingActor, options: { limit?: unknown, startingAfter?: unknown } = {}): Promise<InvoicePage> {
  const limit = options.limit === undefined || options.limit === null || options.limit === '' ? 24 : Number(options.limit)
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new HttpError(422, 'limit is a whole number from 1 to 100.')
  const startingAfter = typeof options.startingAfter === 'string' && options.startingAfter !== '' ? options.startingAfter : undefined
  if (startingAfter !== undefined && !/^in_\w{1,100}$/.test(startingAfter))
    throw new HttpError(422, 'starting_after is the id of an invoice from the previous page.')
  const customer = await teamCustomer(actor.teamId)
  if (!customer)
    return { data: [], has_more: false }
  const page = await listInvoices(customer, { limit, startingAfter })
  return {
    data: page.data.map(invoice => ({
      id: invoice.id,
      number: invoice.number,
      status: invoice.status,
      created: invoice.created.toISOString(),
      period_start: iso(invoice.periodStart),
      period_end: iso(invoice.periodEnd),
      currency: invoice.currency,
      subtotal: invoice.subtotal,
      tax: invoice.tax,
      total: invoice.total,
      amount_due: invoice.amountDue,
      amount_paid: invoice.amountPaid,
      hosted_invoice_url: invoice.hostedInvoiceUrl,
      invoice_pdf: invoice.invoicePdf,
    })),
    has_more: page.hasMore,
  }
}

export interface UpcomingInvoice {
  plan: PlanKey
  price: string
  currency: string
  /** Stripe's preview of the next invoice as it stands: the renewal plus overage reported so far, after tax. Minor units. */
  total: number
  /** The preview's metered lines: overage reported so far, per overage price. */
  usage_lines: Array<{ description: string | null, price: string | null, quantity: number, amount: number }>
  /** Overage per billing meter, measured and projected to the period's end. Empty when the price bills no overage. */
  overage: Array<{
    meter: BillingMeter
    used: number
    limit: number | null
    units: number
    projected_units: number
    cents_per_unit: number
    projected_amount: number
  }>
  /** `total` with the reported overage replaced by the projected overage: what the invoice is heading for. */
  estimated_total: number
  /** The subscription stops at the period's end, so no invoice follows. */
  ends_at: string | null
}

/** Whether `pricingKey`'s subscription carries the plan's overage prices: only monthly prices do (`planPrices`). */
function billsOverage(pricingKey: string): boolean {
  const entry = findPlan(pricingKey)?.pricing?.find(p => p.key === pricingKey)
  return (entry?.interval ?? 'month') === 'month'
}

/** The team's next invoice, or null on Free and when the subscription ends with the period. */
export async function upcomingInvoice(actor: BillingActor, now: Date = new Date()): Promise<UpcomingInvoice | null> {
  const subscription = await teamSubscription(actor.teamId)
  if (!subscription || subscription.endsAt)
    return null
  const customer = await teamCustomer(actor.teamId)
  if (!customer)
    throw new HttpError(409, 'This team\'s subscription has no Stripe customer to invoice.')
  const preview = await upcomingUsageCharges(customer, { subscription: subscription.providerId })
  const report = await usageReport(actor.teamId, { now })
  const overage: UpcomingInvoice['overage'] = []
  if (billsOverage(subscription.pricingKey)) {
    for (const meter of report.meters) {
      const terms = planOverage(subscription.plan, meter.meter)
      if (!terms?.centsPerUnit || meter.projectedOverage === null)
        continue
      overage.push({
        meter: meter.meter,
        used: meter.used,
        limit: meter.limit,
        units: meter.overage,
        projected_units: meter.projectedOverage,
        cents_per_unit: terms.centsPerUnit,
        projected_amount: Math.round(meter.projectedOverage * terms.centsPerUnit),
      })
    }
  }
  const reported = preview.lines.reduce((sum, line) => sum + line.amount, 0)
  const projected = overage.reduce((sum, meter) => sum + meter.projected_amount, 0)
  return {
    plan: subscription.plan,
    price: subscription.pricingKey,
    currency: preview.currency,
    total: preview.total,
    usage_lines: preview.lines.map(line => ({ description: line.description, price: line.priceId, quantity: line.quantity, amount: line.amount })),
    overage,
    estimated_total: preview.total - reported + projected,
    ends_at: subscription.endsAt,
  }
}
