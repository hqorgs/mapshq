import type { FakeStripe } from '../../fixtures/stripe'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { cache } from '@stacksjs/cache'
import { db } from '@stacksjs/database'
import { listen } from '@stacksjs/events'
import { config } from '@stacksjs/config'
import { invalidateEntitlements } from '@stacksjs/payments'
import { actingAs, emailsTo, featureTest, http, mailFake, restoreMail } from '@stacksjs/testing'
import { entitlementsFor } from '../../../app/Billing/entitlements'
import ReconcileSubscriptionsJob from '../../../app/Jobs/ReconcileSubscriptionsJob'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { freshBillingState } from '../../fixtures/billing'
import { startFakeStripe } from '../../fixtures/stripe'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * Subscriptions (#77) and Stripe webhooks (#78), end to end against a Stripe
 * stand-in: checkout, the webhook that makes the plan real, upgrades now and
 * downgrades at the period's end, cancel and resume, the portal, a failed
 * renewal, and the daily reconciliation.
 */

let stripeFake: FakeStripe
let team: { id: number }
let owner: { id: number }
let billing: { id: number }
let developer: { id: number }
const events: Array<{ name: string, payload: any }> = []

async function member(role: string, teamId: number, name: string) {
  const user = await User.create({ name, email: `${name.toLowerCase()}@example.test`, password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  await TeamMember.create({ team_id: teamId, user_id: user.id, role, status: 'active' })
  return user
}

/** Deliver a signed Stripe event to the framework's webhook route. */
async function deliver(type: string, object: Record<string, unknown>) {
  const event = stripeFake.signedEvent(type, object)
  return { response: await http.post('/webhooks/payments', { body: event.body, headers: event.headers }), event }
}

const status = async (as: { id: number } = owner) => (await (await actingAs(as).get('/api/billing')).json() as { data: Record<string, any> }).data

describe('subscriptions and Stripe webhooks (#77, #78)', () => {
  beforeAll(async () => {
    await freshBillingState('subscriptions-sample')
    stripeFake = startFakeStripe()
    team = await Team.create({ name: 'Billing Co' })
    owner = await member('owner', team.id, 'Owner')
    billing = await member('billing', team.id, 'Biller')
    developer = await member('member', team.id, 'Developer')
    await recordTermsAcceptance(team.id, currentTermsVersion())
    invalidateEntitlements({ type: 'team', id: team.id })
    listen('subscription:updated', payload => events.push({ name: 'subscription:updated', payload }))
    listen('payment:failed', payload => events.push({ name: 'payment:failed', payload }))
  }, 60_000)

  beforeEach(() => {
    mailFake()
    events.length = 0
  })

  afterAll(() => {
    restoreMail()
    stripeFake.stop()
  })

  it('starts a checkout for the team with the plan\'s overage prices, once per idempotency key', async () => {
    expect(await status()).toMatchObject({ plan: 'free', price: null })
    const headers = { 'Idempotency-Key': 'checkout-attempt-1' }
    const first = await actingAs(owner).withHeaders(headers).post('/api/billing/checkout', { plan: 'mapshq_pro_monthly' })
    expect(first.status).toBe(201)
    const again = await actingAs(owner).withHeaders(headers).post('/api/billing/checkout', { plan: 'mapshq_pro_monthly' })
    const [a, b] = [await first.json(), await again.json()] as Array<{ data: { id: string, url: string } }>
    expect(b!.data.id).toBe(a!.data.id)
    expect(stripeFake.sessions.size).toBe(1)

    const session = stripeFake.sessions.get(a!.data.id)!
    expect(session).toMatchObject({
      mode: 'subscription',
      line_items: { 0: { price: 'price_mapshq_pro_monthly', quantity: '1' }, 1: { price: 'price_mapshq_pro_sessions_overage' }, 2: { price: 'price_mapshq_pro_requests_overage' } },
      subscription_data: { metadata: { owner_type: 'team', owner_id: String(team.id) } },
      tax_id_collection: { enabled: 'true' },
    })
    expect(session.line_items[1]).not.toHaveProperty('quantity')
    // The team is the customer, made once; the member who checks out is recorded as the payer.
    const teamCustomer = (await db.selectFrom('teams').select(['stripe_id']).where('id', '=', team.id).executeTakeFirst() as { stripe_id: string }).stripe_id
    expect(session.customer).toBe(teamCustomer)
    expect(stripeFake.customers.get(teamCustomer)).toMatchObject({ metadata: { team_id: String(team.id) } })
    expect(session.subscription_data.metadata).toMatchObject({ user_id: String(owner.id) })
    expect(String(session.success_url)).toContain('/dashboard/billing?checkout=success&session_id=')
    expect(String(session.cancel_url)).toContain('/dashboard/billing?checkout=cancelled')
  })

  it('refuses a second checkout while one is being started, and leaves a lock it does not own alone', async () => {
    // Another request is mid-checkout for this team: it holds the lock.
    const theirs = cache.lock(`mapshq:checkout:${team.id}`, 15)
    expect(await theirs.acquire()).toBe(true)
    try {
      const refused = await actingAs(owner).post('/api/billing/checkout', { plan: 'mapshq_pro_monthly' })
      expect(refused.status).toBe(409)
      // The refused request must not have released the other request's lock.
      expect(await theirs.isOwnedByCurrentProcess()).toBe(true)
    }
    finally {
      await theirs.release()
    }
  })

  it('lets only owners and billing members manage the plan', async () => {
    expect((await actingAs(developer).post('/api/billing/checkout', { plan: 'mapshq_pro_monthly' })).status).toBe(403)
    expect((await actingAs(developer).post('/api/billing/plan', { plan: 'mapshq_business_monthly' })).status).toBe(403)
    expect((await featureTest().post('/api/billing/checkout', { plan: 'mapshq_pro_monthly' })).status).toBe(401)
    expect((await actingAs(billing).get('/api/billing')).status).toBe(200)
    expect((await actingAs(owner).post('/api/billing/checkout', { plan: 'mapshq_pro_sessions_overage' })).status).toBe(422)
    expect((await actingAs(owner).post('/api/billing/checkout', { plan: 'free' })).status).toBe(422)
  })

  it('makes the plan real when Stripe reports the paid checkout, however often it does', async () => {
    const sessionId = [...stripeFake.sessions.keys()][0]!
    const subscription = stripeFake.completeCheckout(sessionId)
    const session = stripeFake.sessions.get(sessionId)!
    const { response } = await deliver('checkout.session.completed', { id: sessionId, object: 'checkout.session', mode: 'subscription', subscription: subscription.id, customer: session.customer })
    expect(response.status).toBeLessThan(300)
    expect(await status()).toMatchObject({ plan: 'pro', status: 'active', price: 'mapshq_pro_monthly' })
    expect((await entitlementsFor(team.id)).allowance.requests).toBe(100_000)
    expect(events).toEqual([{ name: 'subscription:updated', payload: expect.objectContaining({ teamId: team.id, status: 'active', plan: 'pro', previousStatus: null }) }])

    // The member who checked out is the row's payer.
    const row = await db.selectFrom('subscriptions').selectAll().where('provider_id', '=', subscription.id).executeTakeFirst() as Record<string, any>
    // `user_id` is a bigint, which PostgreSQL hands back as a string.
    expect(Number(row.user_id)).toBe(owner.id)
    expect(row).toMatchObject({ owner_type: 'team', owner_id: String(team.id) })

    await deliver('customer.subscription.created', subscription)
    expect(await db.selectFrom('subscriptions').selectAll().where('owner_id', '=', String(team.id)).execute()).toHaveLength(1)
    expect((await actingAs(owner).post('/api/billing/checkout', { plan: 'mapshq_business_monthly' })).status).toBe(409)
  })

  it('refuses a webhook that is not signed by Stripe', async () => {
    const event = stripeFake.signedEvent('customer.subscription.deleted', { id: 'sub_forged' })
    const forged = await http.post('/webhooks/payments', { body: event.body, headers: { ...event.headers, 'Stripe-Signature': 't=1,v1=00' } })
    expect(forged.status).toBe(400)
    expect((await http.post('/webhooks/payments', { body: event.body })).status).toBe(400)
  })

  it('upgrades now, prorated, and downgrades at the end of the period', async () => {
    const up = await actingAs(billing).withHeaders({ 'Idempotency-Key': 'up-1' }).post('/api/billing/plan', { plan: 'mapshq_business_monthly' })
    expect(up.status).toBe(200)
    expect(((await up.json()) as { data: { at: string } }).data.at).toBe('now')
    const subscription = [...stripeFake.subscriptions.values()][0]!
    expect(subscription.items.data.map((i: any) => i.price.id).sort()).toEqual(['price_mapshq_business_monthly', 'price_mapshq_business_permanent_overage', 'price_mapshq_business_requests_overage', 'price_mapshq_business_sessions_overage'])
    expect(stripeFake.requests.find(r => r.method === 'POST' && r.path === `/v1/subscriptions/${subscription.id}`)!.body).toMatchObject({ proration_behavior: 'create_prorations' })
    expect(await status()).toMatchObject({ plan: 'business', price: 'mapshq_business_monthly' })

    const down = await actingAs(owner).post('/api/billing/plan', { plan: 'mapshq_pro_monthly' })
    expect(((await down.json()) as { data: { at: string } }).data.at).toBe('period_end')
    const pending = await status()
    expect(pending).toMatchObject({ plan: 'business', pending_change: { price: 'mapshq_pro_monthly' } })

    // Asking for the current plan takes the downgrade back.
    const keep = await actingAs(owner).post('/api/billing/plan', { plan: 'mapshq_business_monthly' })
    expect(((await keep.json()) as { data: { cancelled_pending?: boolean } }).data.cancelled_pending).toBe(true)
    expect((await status()).pending_change).toBeNull()
    expect((await actingAs(owner).post('/api/billing/plan', { plan: 'mapshq_business_monthly' })).status).toBe(409)

    // Downgrade again, and let the period end: Stripe applies it and says so.
    await actingAs(owner).post('/api/billing/plan', { plan: 'mapshq_pro_monthly' })
    const applied = stripeFake.applySchedule(subscription.id)
    await deliver('customer.subscription.updated', applied)
    expect(await status()).toMatchObject({ plan: 'pro', price: 'mapshq_pro_monthly', pending_change: null })
  })

  it('previews a plan change with Stripe\'s prorated amounts and changes nothing (#123)', async () => {
    const subscription = [...stripeFake.subscriptions.values()][0]!
    stripeFake.previews.set(subscription.id, {
      currency: 'usd',
      total: 6450,
      amount_due: 6450,
      lines: { object: 'list', data: [
        { description: 'Unused time on Pro after 6 Dec 2026', amount: -2550, parent: { subscription_item_details: { proration: true } } },
        { description: 'Remaining time on Business after 6 Dec 2026', amount: 9000, parent: { subscription_item_details: { proration: true } } },
        { description: '1 × Business (at $99.00 / month)', amount: 9900, proration: false },
        { description: 'Overage, older API shape', amount: 0, proration: true },
      ] },
    })
    const changes = () => stripeFake.requests.filter(r => r.method === 'POST' && (r.path.startsWith('/v1/subscriptions') || r.path.startsWith('/v1/subscription_schedules'))).length
    const before = changes()

    const response = await actingAs(billing).get('/api/billing/plan/preview?plan=mapshq_business_monthly')
    expect(response.status).toBe(200)
    const { data } = await response.json() as { data: Record<string, any> }
    expect(data).toMatchObject({ plan: 'mapshq_business_monthly', at: 'now', currency: 'usd', prorated: -2550 + 9000, total: 6450, amount_due: 6450 })
    expect(data.lines).toEqual([
      { description: 'Unused time on Pro after 6 Dec 2026', amount: -2550, proration: true },
      { description: 'Remaining time on Business after 6 Dec 2026', amount: 9000, proration: true },
      { description: '1 × Business (at $99.00 / month)', amount: 9900, proration: false },
      { description: 'Overage, older API shape', amount: 0, proration: true },
    ])
    expect(Date.parse(data.effective_at)).toBeLessThanOrEqual(Date.now())
    expect(Date.parse(data.invoice_at)).toBeGreaterThan(Date.now())

    // Stripe was asked about the target plan, prorated from now, and nothing about the subscription moved.
    const asked = stripeFake.requests.filter(r => r.path === '/v1/invoices/create_preview').at(-1)!
    expect(asked.body).toMatchObject({ customer: subscription.customer, subscription: subscription.id, subscription_details: { proration_behavior: 'create_prorations' } })
    expect(JSON.stringify(asked.body)).toContain('price_mapshq_business_monthly')
    expect(changes()).toBe(before)
    expect(await status()).toMatchObject({ plan: 'pro', price: 'mapshq_pro_monthly', pending_change: null })

    // The current plan has nothing to preview; an unknown or missing plan is refused; only billing roles may ask.
    expect((await actingAs(owner).get('/api/billing/plan/preview?plan=mapshq_pro_monthly')).status).toBe(409)
    expect((await actingAs(owner).get('/api/billing/plan/preview?plan=mapshq_gold_monthly')).status).toBe(422)
    expect((await actingAs(owner).get('/api/billing/plan/preview')).status).toBe(422)
    expect((await actingAs(developer).get('/api/billing/plan/preview?plan=mapshq_business_monthly')).status).toBe(403)
  })

  it('cancels at the period\'s end, resumes, and opens the portal on the team\'s customer', async () => {
    const cancelled = await actingAs(owner).post('/api/billing/cancel')
    expect(cancelled.status).toBe(200)
    expect(((await cancelled.json()) as { data: { ends_at: string | null } }).data.ends_at).toBeTruthy()
    expect(await status()).toMatchObject({ plan: 'pro', status: 'active' })
    expect((await actingAs(owner).post('/api/billing/resume')).status).toBe(200)
    expect((await status()).ends_at).toBeNull()
    expect((await actingAs(owner).post('/api/billing/resume')).status).toBe(409)

    const portal = await actingAs(billing).post('/api/billing/portal')
    expect(portal.status).toBe(200)
    expect(((await portal.json()) as { data: { url: string } }).data.url).toContain('billing.stripe.test')
    const customer = (await db.selectFrom('teams').select(['stripe_id']).where('id', '=', team.id).executeTakeFirst() as { stripe_id: string }).stripe_id
    expect(stripeFake.requests.find(r => r.path === '/v1/billing_portal/sessions')!.body).toMatchObject({ customer })
  })

  it('keeps the plan while Stripe retries a failed renewal, emails once, and drops to Free when it gives up', async () => {
    const subscription = [...stripeFake.subscriptions.values()][0]!
    subscription.status = 'past_due'
    const nextAttempt = Math.floor(Date.now() / 1000) + 3 * 86_400
    await deliver('invoice.payment_failed', { id: 'in_1', object: 'invoice', subscription: subscription.id, amount_due: 2900, currency: 'usd', attempt_count: 1, next_payment_attempt: nextAttempt })
    expect(await status()).toMatchObject({ plan: 'pro', status: 'past_due' })
    expect((await entitlementsFor(team.id)).allowance.requests).toBe(100_000)
    expect(emailsTo('owner@example.test')).toHaveLength(1)
    expect(emailsTo('biller@example.test')).toHaveLength(1)
    expect(emailsTo('developer@example.test')).toHaveLength(0)
    expect(String(emailsTo('owner@example.test')[0]!.subject)).toContain('payment failed')
    expect(events.filter(e => e.name === 'payment:failed').map(e => e.payload)).toEqual([{ teamId: team.id, subscription: subscription.id, invoiceId: 'in_1', attempt: 1, nextAttempt: new Date(nextAttempt * 1000).toISOString() }])

    // A retry in between sends nothing more.
    await deliver('invoice.payment_failed', { id: 'in_1', object: 'invoice', subscription: subscription.id, amount_due: 2900, currency: 'usd', attempt_count: 2, next_payment_attempt: nextAttempt + 86_400 })
    expect(emailsTo('owner@example.test')).toHaveLength(1)

    // Stripe gives up: the last failure is mailed, and the cancelled subscription leaves the team on Free.
    Object.assign(subscription, { status: 'canceled', ended_at: Math.floor(Date.now() / 1000) })
    await deliver('invoice.payment_failed', { id: 'in_1', object: 'invoice', subscription: subscription.id, amount_due: 2900, currency: 'usd', attempt_count: 4, next_payment_attempt: null })
    await deliver('customer.subscription.deleted', subscription)
    expect(emailsTo('owner@example.test')).toHaveLength(2)
    expect(await status()).toMatchObject({ plan: 'free' })
    expect((await entitlementsFor(team.id)).allowance.requests).toBe(10_000)
  })

  it('repairs a subscription whose webhook never arrived, daily', async () => {
    // A new subscription paid for, and its webhook lost.
    const checkout = await actingAs(owner).post('/api/billing/checkout', { plan: 'mapshq_pro_yearly' })
    const sessionId = ((await checkout.json()) as { data: { id: string } }).data.id
    const subscription = stripeFake.completeCheckout(sessionId)
    expect(await status()).toMatchObject({ plan: 'free' })

    await ReconcileSubscriptionsJob.handle()
    expect(await status()).toMatchObject({ plan: 'pro', price: 'mapshq_pro_yearly' })
    expect(events.map(e => e.name)).toContain('subscription:updated')

    // A change made at Stripe with no webhook is picked up too.
    subscription.cancel_at_period_end = true
    await ReconcileSubscriptionsJob.handle()
    expect((await status()).ends_at).toBeTruthy()
  })

  it('does not fail every day while Stripe has no key', async () => {
    const stripe = (config as unknown as { payment: { stripe: { secretKey: string } } }).payment.stripe
    const key = stripe.secretKey
    stripe.secretKey = ''
    try {
      expect(await ReconcileSubscriptionsJob.handle()).toBeUndefined()
    }
    finally {
      stripe.secretKey = key
    }
  })
})
