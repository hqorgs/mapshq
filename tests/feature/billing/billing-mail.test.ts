import type { FakeStripe } from '../../fixtures/stripe'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { invalidateEntitlements } from '@stacksjs/payments'
import { actingAs, emailsTo, http, mailFake, restoreMail } from '@stacksjs/testing'
import { billingChangeOf } from '../../../app/Billing/webhooks'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { billingChanged, invoiceAvailable } from '../../../app/Notifications/BillingChanged'
import { setNoticePreferences } from '../../../app/Support/team-notices'
import { freshBillingState } from '../../fixtures/billing'
import { startFakeStripe } from '../../fixtures/stripe'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * The billing emails (#105): a subscription starting, changing plan, being
 * cancelled or resumed, a failed payment recovering, and each paid invoice,
 * to the owners and billing members who keep the notice on.
 */

let stripeFake: FakeStripe
let team: { id: number }
let owner: { id: number }
let billing: { id: number }

async function member(role: string, teamId: number, name: string) {
  const user = await User.create({ name, email: `${name.toLowerCase()}@mail.example.test`, password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  await TeamMember.create({ team_id: teamId, user_id: user.id, role, status: 'active' })
  return user
}

async function deliver(type: string, object: Record<string, unknown>) {
  const event = stripeFake.signedEvent(type, object)
  const response = await http.post('/webhooks/payments', { body: event.body, headers: event.headers })
  expect(response.status).toBeLessThan(300)
}

const subjects = (who: string): string[] => emailsTo(`${who}@mail.example.test`).map(m => String(m.subject))

describe('what a subscription change means for its members (#105)', () => {
  const at = (iso: string) => new Date(iso)
  const live = { status: 'active', plan: 'mapshq_pro_monthly', endsAt: null }

  it('names each change once, and nothing for a renewal', () => {
    expect(billingChangeOf({ ...live, previous: null })).toEqual({ kind: 'started', plan: 'pro' })
    expect(billingChangeOf({ ...live, previous: { status: 'incomplete', plan: 'mapshq_pro_monthly', endsAt: null } })).toEqual({ kind: 'started', plan: 'pro' })
    expect(billingChangeOf({ ...live, plan: 'mapshq_business_monthly', previous: { status: 'active', plan: 'mapshq_pro_monthly', endsAt: null } })).toEqual({ kind: 'plan_changed', from: 'pro', to: 'business' })
    expect(billingChangeOf({ ...live, endsAt: at('2027-01-31T00:00:00Z'), previous: { status: 'active', plan: 'mapshq_pro_monthly', endsAt: null } })).toEqual({ kind: 'cancellation_scheduled', plan: 'pro', endsAt: at('2027-01-31T00:00:00Z') })
    expect(billingChangeOf({ ...live, previous: { status: 'active', plan: 'mapshq_pro_monthly', endsAt: at('2027-01-31T00:00:00Z') } })).toEqual({ kind: 'cancellation_withdrawn', plan: 'pro' })
    expect(billingChangeOf({ ...live, status: 'canceled', previous: { status: 'active', plan: 'mapshq_pro_monthly', endsAt: null } })).toEqual({ kind: 'cancelled', plan: 'pro' })
    // A renewal, a repeat, and the move to past_due while Stripe retries.
    expect(billingChangeOf({ ...live, previous: { status: 'active', plan: 'mapshq_pro_monthly', endsAt: null } })).toBeNull()
    expect(billingChangeOf({ ...live, status: 'past_due', previous: { status: 'active', plan: 'mapshq_pro_monthly', endsAt: null } })).toBeNull()
  })

  it('leaves a subscription Stripe ended after its retries to the payment-failure email', () => {
    expect(billingChangeOf({ ...live, status: 'canceled', previous: { status: 'past_due', plan: 'mapshq_pro_monthly', endsAt: null } })).toBeNull()
    expect(billingChangeOf({ ...live, status: 'canceled', previous: { status: 'unpaid', plan: 'mapshq_pro_monthly', endsAt: null } })).toBeNull()
  })

  it('writes subjects that differ, links only to the configured billing page, and never prints a card or key', () => {
    const payloads = [
      billingChanged({ kind: 'started', plan: 'pro' }),
      billingChanged({ kind: 'plan_changed', from: 'pro', to: 'business' }),
      billingChanged({ kind: 'cancellation_scheduled', plan: 'pro', endsAt: at('2027-01-31T00:00:00Z') }),
      billingChanged({ kind: 'cancellation_withdrawn', plan: 'pro' }),
      billingChanged({ kind: 'cancelled', plan: 'pro' }),
      billingChanged({ kind: 'payment_recovered', plan: 'pro', amount: 2900, currency: 'usd' }),
      invoiceAvailable({ number: 'MHQ-0012', amount: 2900, currency: 'usd', paidAt: at('2027-01-02T00:00:00Z') }),
    ]
    expect(new Set(payloads.map(p => p.subject)).size).toBe(payloads.length)
    for (const payload of payloads) {
      expect(payload.action?.url).toBe(config.mapshq.quota.billingUrl)
      expect(`${payload.subject} ${payload.body}`).not.toMatch(/mapshq_(sk|pk)_|\b\d{12,19}\b|password/i)
      expect(`${payload.subject} ${payload.body}`).not.toMatch(/[\u2013\u2014]/)
    }
    expect(payloads[2]!.subject).toBe('Your MapsHQ Pro plan ends on January 31, 2027')
    expect(payloads[5]!.body).toContain('$29.00')
    expect(payloads[6]!.subject).toBe('Your MapsHQ invoice MHQ-0012 for $29.00')
  })
})

describe('billing emails from Stripe\'s webhooks (#105)', () => {
  beforeAll(async () => {
    await freshBillingState('billing-mail')
    stripeFake = startFakeStripe()
    team = await Team.create({ name: 'Mail Billing Co' })
    owner = await member('owner', team.id, 'MailOwner')
    billing = await member('billing', team.id, 'MailBiller')
    await member('member', team.id, 'MailDeveloper')
    await recordTermsAcceptance(team.id, currentTermsVersion())
    invalidateEntitlements({ type: 'team', id: team.id })
  }, 60_000)

  beforeEach(() => {
    mailFake()
  })

  afterAll(() => {
    restoreMail()
    stripeFake.stop()
  })

  it('welcomes the owners and billing members to the plan once, and nobody else', async () => {
    const started = await actingAs(owner).withHeaders({ 'Idempotency-Key': 'mail-checkout-1' }).post('/api/billing/checkout', { plan: 'mapshq_pro_monthly' })
    const sessionId = ((await started.json()) as { data: { id: string } }).data.id
    const subscription = stripeFake.completeCheckout(sessionId)
    const session = stripeFake.sessions.get(sessionId)!
    await deliver('checkout.session.completed', { id: sessionId, object: 'checkout.session', mode: 'subscription', subscription: subscription.id, customer: session.customer })
    await deliver('customer.subscription.created', subscription)
    expect(subjects('mailowner')).toEqual(['Your team is on MapsHQ Pro'])
    expect(subjects('mailbiller')).toEqual(['Your team is on MapsHQ Pro'])
    expect(subjects('maildeveloper')).toEqual([])
  })

  it('tells them when the plan changes', async () => {
    await actingAs(owner).withHeaders({ 'Idempotency-Key': 'mail-up-1' }).post('/api/billing/plan', { plan: 'mapshq_business_monthly' })
    expect(subjects('mailowner')).toEqual(['Your MapsHQ plan changed to Business'])
    expect(subjects('mailbiller')).toEqual(['Your MapsHQ plan changed to Business'])
  })

  it('tells them when a cancellation is scheduled in Stripe\'s portal, and when it is taken back', async () => {
    const subscription = [...stripeFake.subscriptions.values()][0]!
    Object.assign(subscription, { cancel_at_period_end: true })
    await deliver('customer.subscription.updated', subscription)
    Object.assign(subscription, { cancel_at_period_end: false })
    await deliver('customer.subscription.updated', subscription)
    const [scheduled, resumed] = subjects('mailbiller')
    expect(scheduled).toMatch(/^Your MapsHQ Business plan ends on /)
    expect(resumed).toBe('Your MapsHQ Business plan continues')
    expect(subjects('mailowner')).toEqual(subjects('mailbiller'))
  })

  // The dashboard's cancel and resume write the row directly, so no
  // onSubscriptionSynced handler hears them and Stripe's webhook after finds
  // nothing new: stacksjs/stacks#3731. Runs with `--todo` until it is merged.
  it.todo('tells them when the dashboard schedules a cancellation, and takes it back', async () => {
    await actingAs(owner).post('/api/billing/cancel')
    await actingAs(owner).post('/api/billing/resume')
    const [scheduled, resumed] = subjects('mailbiller')
    expect(scheduled).toMatch(/^Your MapsHQ Business plan ends on /)
    expect(resumed).toBe('Your MapsHQ Business plan continues')
  })

  it('mails each paid invoice, and a recovered payment, to those who keep them on', async () => {
    const subscription = [...stripeFake.subscriptions.values()][0]!
    await setNoticePreferences(billing.id, { invoices: false })
    await deliver('invoice.paid', { id: 'in_mail_1', object: 'invoice', subscription: subscription.id, number: 'MHQ-0001', amount_paid: 9900, currency: 'usd', attempt_count: 1 })
    expect(subjects('mailowner')).toEqual(['Your MapsHQ invoice MHQ-0001 for $99.00'])
    expect(subjects('mailbiller')).toEqual([])

    await deliver('invoice.paid', { id: 'in_mail_2', object: 'invoice', subscription: subscription.id, number: 'MHQ-0002', amount_paid: 9900, currency: 'usd', attempt_count: 3 })
    expect(subjects('mailowner').slice(1)).toEqual(['Payment received: MapsHQ Business continues', 'Your MapsHQ invoice MHQ-0002 for $99.00'])
    expect(subjects('mailbiller')).toEqual(['Payment received: MapsHQ Business continues'])

    // A zero invoice (a trial, a credit) is not worth an email.
    await deliver('invoice.paid', { id: 'in_mail_3', object: 'invoice', subscription: subscription.id, number: 'MHQ-0003', amount_paid: 0, currency: 'usd', attempt_count: 1 })
    expect(subjects('mailowner')).toHaveLength(3)
    await setNoticePreferences(billing.id, { invoices: true })
  })

  it('says the plan ended when a subscription is cancelled at once', async () => {
    const subscription = [...stripeFake.subscriptions.values()][0]!
    Object.assign(subscription, { status: 'canceled', ended_at: Math.floor(Date.now() / 1000) })
    await deliver('customer.subscription.deleted', subscription)
    expect(subjects('mailowner')).toEqual(['Your MapsHQ Business plan has ended'])
  })
})
