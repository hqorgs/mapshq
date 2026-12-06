/**
 * The billing page's account view (#123): what Stripe holds about the team's
 * subscription and the customer that pays for it, and the billing details
 * Stripe Tax and the invoices use.
 *
 * Every amount and date here is Stripe's: the renewal date is the
 * subscription item's period end, the failed payment is the latest invoice as
 * Stripe left it. Nothing is recomputed locally (#123 scope).
 */

import type Stripe from 'stripe'
import type { BillingActor } from './subscriptions'
import { HttpError } from '@stacksjs/error-handling'
import { stripe } from '@stacksjs/payments'
import { auditBilling } from '../Support/audit'
import { teamCustomer } from './invoices'
import { teamSubscription } from './subscriptions'

export interface BillingAddress {
  line1: string
  line2: string | null
  city: string
  postal_code: string
  state: string | null
  /** ISO 3166-1 alpha-2. */
  country: string
}

export interface BillingAccount {
  /** When the current period ends: the renewal date, or the end date when cancelled. */
  current_period_end: string | null
  cancel_at_period_end: boolean
  trial_end: string | null
  payment_method: { brand: string, last4: string, exp_month: number, exp_year: number } | null
  /** The latest invoice when Stripe could not collect it. */
  past_due: { amount_due: number, currency: string, next_attempt_at: string | null, hosted_invoice_url: string | null } | null
  details: { name: string | null, email: string | null, address: BillingAddress | null, tax_id: { type: string, value: string } | null } | null
}

const at = (seconds: number | null | undefined): string | null => typeof seconds === 'number' ? new Date(seconds * 1000).toISOString() : null

function paymentMethod(method: string | Stripe.PaymentMethod | null | undefined): BillingAccount['payment_method'] {
  if (!method || typeof method === 'string')
    return null
  if (method.card)
    return { brand: method.card.brand, last4: method.card.last4, exp_month: method.card.exp_month, exp_year: method.card.exp_year }
  if (method.sepa_debit)
    return { brand: 'sepa_debit', last4: method.sepa_debit.last4 ?? '****', exp_month: 0, exp_year: 0 }
  if (method.us_bank_account)
    return { brand: method.us_bank_account.bank_name ?? 'us_bank_account', last4: method.us_bank_account.last4 ?? '****', exp_month: 0, exp_year: 0 }
  if (method.link)
    return { brand: 'link', last4: method.link.email?.slice(0, 4) ?? 'link', exp_month: 0, exp_year: 0 }
  return null
}

function address(value: Stripe.Address | null | undefined): BillingAddress | null {
  if (!value?.line1 || !value.country)
    return null
  return { line1: value.line1, line2: value.line2 || null, city: value.city ?? '', postal_code: value.postal_code ?? '', state: value.state || null, country: value.country }
}

/** The team's subscription and paying customer, as Stripe has them. */
export async function billingAccount(actor: BillingActor): Promise<BillingAccount> {
  const [subscription, customerId] = await Promise.all([teamSubscription(actor.teamId), teamCustomer(actor.teamId)])
  const account: BillingAccount = { current_period_end: null, cancel_at_period_end: false, trial_end: null, payment_method: null, past_due: null, details: null }

  const [foundCustomer, sub] = await Promise.all([
    customerId ? stripe.customers.retrieve(customerId, { expand: ['tax_ids', 'invoice_settings.default_payment_method'] }) : Promise.resolve(null),
    subscription ? stripe.subscriptions.retrieve(subscription.providerId, { expand: ['default_payment_method', 'latest_invoice'] }) : Promise.resolve(null),
  ])
  const customer: Stripe.Customer | null = foundCustomer && !('deleted' in foundCustomer && foundCustomer.deleted)
    ? foundCustomer as Stripe.Customer
    : null

  if (sub) {
    const licensed = sub.items.data.find(item => item.price.recurring?.usage_type !== 'metered') ?? sub.items.data[0]
    account.current_period_end = at(licensed?.current_period_end)
    account.cancel_at_period_end = Boolean(sub.cancel_at_period_end)
    account.trial_end = sub.status === 'trialing' ? at(sub.trial_end) : null
    account.payment_method = paymentMethod(sub.default_payment_method as Stripe.PaymentMethod | null)
    const invoice = sub.latest_invoice as Stripe.Invoice | null
    if ((sub.status === 'past_due' || sub.status === 'unpaid') && invoice && typeof invoice !== 'string' && invoice.status === 'open') {
      account.past_due = {
        amount_due: invoice.amount_due,
        currency: invoice.currency,
        next_attempt_at: at(invoice.next_payment_attempt),
        hosted_invoice_url: invoice.hosted_invoice_url ?? null,
      }
    }
  }

  if (customer) {
    account.payment_method ??= paymentMethod(customer.invoice_settings?.default_payment_method as Stripe.PaymentMethod | null)
    const taxId = customer.tax_ids?.data[0]
    account.details = {
      name: customer.name ?? null,
      email: customer.email ?? null,
      address: address(customer.address),
      tax_id: taxId ? { type: taxId.type, value: taxId.value } : null,
    }
  }

  return account
}

export interface BillingDetailsInput {
  name?: unknown
  address?: unknown
  tax_id?: unknown
}

const text = (value: unknown, field: string, max: number, required = true): string | null => {
  if (value === undefined || value === null) {
    if (required)
      throw new HttpError(422, `${field} is required.`)
    return null
  }
  if (typeof value !== 'string')
    throw new HttpError(422, `${field} is text of at most ${max} characters.`)
  const trimmed = value.trim()
  if (!trimmed) {
    if (required)
      throw new HttpError(422, `${field} is required.`)
    return null
  }
  if (trimmed.length > max)
    throw new HttpError(422, `${field} is text of at most ${max} characters.`)
  return trimmed
}

/** Stripe's tax id types (https://docs.stripe.com/api/tax_ids/object#tax_id_object-type) are lowercase words joined by underscores. */
const TAX_ID_TYPE = /^[a-z]{2}_[a-z0-9_]{2,24}$/

/** Set the company name, address and tax id Stripe puts on the team's invoices and uses for Stripe Tax. */
export async function updateBillingDetails(actor: BillingActor, input: BillingDetailsInput): Promise<BillingAccount['details']> {
  const customerId = await teamCustomer(actor.teamId)
  if (!customerId)
    throw new HttpError(404, 'This team has no billing account yet: subscribe to a plan first.')

  const name = text(input.name, 'name', 200)
  const raw = (input.address ?? {}) as Record<string, unknown>
  if (typeof raw !== 'object' || Array.isArray(raw))
    throw new HttpError(422, 'address is an object.')
  const country = text(raw.country, 'address.country', 2)!.toUpperCase()
  if (!/^[A-Z]{2}$/.test(country))
    throw new HttpError(422, 'address.country is a two-letter country code.')
  const addressParams: Stripe.AddressParam = {
    line1: text(raw.line1, 'address.line1', 200)!,
    line2: text(raw.line2, 'address.line2', 200, false) ?? '',
    city: text(raw.city, 'address.city', 100)!,
    // Some countries (e.g. Hong Kong, UAE, Panama) have no postal codes.
    postal_code: text(raw.postal_code, 'address.postal_code', 20, false) ?? '',
    state: text(raw.state, 'address.state', 100, false) ?? '',
    country,
  }

  let taxId: { type: string, value: string } | null = null
  if (input.tax_id !== undefined && input.tax_id !== null && input.tax_id !== '') {
    if (typeof input.tax_id !== 'object' || Array.isArray(input.tax_id))
      throw new HttpError(422, 'tax_id must be an object with type and value.')
    const given = input.tax_id as Record<string, unknown>
    const type = text(given.type, 'tax_id.type', 28)!
    if (!TAX_ID_TYPE.test(type))
      throw new HttpError(422, 'tax_id.type is a Stripe tax id type such as eu_vat or us_ein.')
    taxId = { type, value: text(given.value, 'tax_id.value', 50)! }
  }

  // One tax id per team: create the replacement BEFORE deleting old ones so
  // a rejected VAT/EIN never destroys the customer's existing valid tax id.
  const existing = (await stripe.customers.listTaxIds(customerId, { limit: 10 })).data
  const keep = taxId ? existing.find(t => t.type === taxId!.type && t.value === taxId!.value) : undefined
  if (taxId && !keep) {
    try {
      await stripe.customers.createTaxId(customerId, { type: taxId.type as Stripe.TaxIdCreateParams.Type, value: taxId.value })
    }
    catch (error) {
      const type = (error as { type?: string })?.type
      const detail = type === 'StripeInvalidRequestError' && error instanceof Error ? error.message : 'invalid tax id format or type'
      throw new HttpError(422, `Stripe did not accept the tax id: ${detail}`)
    }
  }
  for (const stored of existing) {
    if (stored !== keep)
      await stripe.customers.deleteTaxId(customerId, stored.id)
  }

  const updated = await stripe.customers.update(customerId, { name: name!, address: addressParams, tax: { validate_location: 'deferred' } })
  await auditBilling('billing.details_updated', actor.teamId, 'Updated the billing details', { properties: { country, tax_id_type: taxId?.type ?? null } })
  return {
    name: updated.name ?? name,
    email: updated.email ?? null,
    address: address((updated.address ?? {
      line1: addressParams.line1 ?? null,
      line2: addressParams.line2 ?? null,
      city: addressParams.city ?? null,
      postal_code: addressParams.postal_code ?? null,
      state: addressParams.state ?? null,
      country: addressParams.country ?? null,
    }) as Stripe.Address),
    tax_id: taxId,
  }
}
