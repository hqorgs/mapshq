import type { FakeStripe } from '../../fixtures/stripe'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { invalidateEntitlements } from '@stacksjs/payments'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { actingAs, featureTest, http } from '@stacksjs/testing'
import { usageCounter } from '../../../app/Billing/meter'
import { clearUsageCache } from '../../../app/Billing/usage'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { freshBillingState } from '../../fixtures/billing'
import { startFakeStripe } from '../../fixtures/stripe'
import { teamHeaders } from '../../fixtures/team'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * The dashboard billing page's data (#123): the subscription and paying
 * customer as Stripe holds them, the billing details form, and the team's
 * usage for the usage-vs-quota card. Owners and billing members only.
 */

let stripeFake: FakeStripe

async function member(role: string, teamId: number, name: string) {
  const user = await User.create({ name, email: `${name.toLowerCase()}@billing-page.test`, password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  await TeamMember.create({ team_id: teamId, user_id: user.id, role, status: 'active' })
  return user
}

async function teamWith(name: string) {
  const team = await Team.create({ name })
  const owner = await member('owner', team.id, `${name.replace(/\W/g, '')}Owner`)
  await recordTermsAcceptance(team.id, currentTermsVersion())
  invalidateEntitlements({ type: 'team', id: team.id })
  return { team, owner }
}

async function subscribe(owner: { id: number }): Promise<{ subscription: Record<string, any>, customer: string }> {
  const started = await (await actingAs(owner).post('/api/billing/checkout', { plan: 'mapshq_pro_monthly' })).json() as { data: { id: string } }
  const subscription = stripeFake.completeCheckout(started.data.id)
  const session = stripeFake.sessions.get(started.data.id)!
  const event = stripeFake.signedEvent('checkout.session.completed', { id: session.id, object: 'checkout.session', mode: 'subscription', subscription: subscription.id, customer: session.customer })
  expect((await http.post('/webhooks/payments', { body: event.body, headers: event.headers })).status).toBeLessThan(300)
  return { subscription, customer: String(session.customer) }
}

const details = {
  name: 'Acme GmbH',
  address: { line1: 'Unter den Linden 1', city: 'Berlin', postal_code: '10117', country: 'de' },
  tax_id: { type: 'eu_vat', value: 'DE123456789' },
}

describe('billing page (#123)', () => {
  let acme: Awaited<ReturnType<typeof teamWith>>
  let developer: { id: number }
  let subscriptionId: string
  let customer: string

  beforeAll(async () => {
    await freshBillingState('billing-page')
    stripeFake = startFakeStripe()
    acme = await teamWith('Acme Billing Page')
    developer = await member('member', acme.team.id, 'BillingPageDeveloper')
  }, 60_000)

  afterAll(() => stripeFake.stop())

  it('has an empty account and refuses details before the team subscribes', async () => {
    const response = await actingAs(acme.owner).get('/api/billing/account')
    expect(response.status).toBe(200)
    expect((await response.json() as { data: unknown }).data).toEqual({ current_period_end: null, cancel_at_period_end: false, trial_end: null, payment_method: null, past_due: null, details: null })
    expect((await actingAs(acme.owner).put('/api/billing/details', details)).status).toBe(404)
  })

  it('shows the renewal date and card Stripe holds for the subscription', async () => {
    ;({ subscription: { id: subscriptionId }, customer } = await subscribe(acme.owner) as any)
    stripeFake.attachCard(subscriptionId, { brand: 'mastercard', last4: '4444', exp_month: 3, exp_year: 2031 })

    const { data } = await (await actingAs(acme.owner).get('/api/billing/account')).json() as { data: Record<string, any> }
    expect(Date.parse(data.current_period_end)).toBeGreaterThan(Date.now())
    expect(data).toMatchObject({ cancel_at_period_end: false, trial_end: null, past_due: null, payment_method: { brand: 'mastercard', last4: '4444', exp_month: 3, exp_year: 2031 } })
    expect(data.details).toMatchObject({ address: null, tax_id: null })
  })

  it('saves the billing details and tax id on the paying customer, and audits it', async () => {
    const response = await actingAs(acme.owner).put('/api/billing/details', details)
    expect(response.status).toBe(200)
    const { data } = await response.json() as { data: Record<string, any> }
    expect(data).toMatchObject({
      name: 'Acme GmbH',
      address: { line1: 'Unter den Linden 1', line2: null, city: 'Berlin', postal_code: '10117', state: null, country: 'DE' },
      tax_id: { type: 'eu_vat', value: 'DE123456789' },
    })
    expect(stripeFake.customers.get(customer)!.tax_ids).toHaveLength(1)

    const audit = await db.selectFrom('activities').select(['type', 'properties']).where('team_id', '=', acme.team.id).where('type', '=', 'billing.details_updated').execute() as Array<{ properties: string }>
    expect(audit).toHaveLength(1)
    expect(JSON.parse(audit[0]!.properties)).toMatchObject({ country: 'DE', tax_id_type: 'eu_vat' })
  })

  it('leaves an unchanged tax id alone and replaces a changed one', async () => {
    const before = stripeFake.customers.get(customer)!.tax_ids[0].id
    expect((await actingAs(acme.owner).put('/api/billing/details', details)).status).toBe(200)
    expect(stripeFake.customers.get(customer)!.tax_ids[0].id).toBe(before)

    expect((await actingAs(acme.owner).put('/api/billing/details', { ...details, tax_id: { type: 'eu_vat', value: 'DE987654321' } })).status).toBe(200)
    const after = stripeFake.customers.get(customer)!.tax_ids
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ value: 'DE987654321' })

    expect((await actingAs(acme.owner).put('/api/billing/details', { ...details, tax_id: null })).status).toBe(200)
    expect(stripeFake.customers.get(customer)!.tax_ids).toHaveLength(0)
  })

  it('validates the details and reports a tax id Stripe rejects', async () => {
    const put = (body: unknown) => actingAs(acme.owner).put('/api/billing/details', body)
    expect((await put({ ...details, name: '' })).status).toBe(422)
    expect((await put({ ...details, address: { ...details.address, country: 'Germany' } })).status).toBe(422)
    expect((await put({ ...details, address: { ...details.address, line1: '' } })).status).toBe(422)
    expect((await put({ ...details, tax_id: { type: 'VAT', value: 'x' } })).status).toBe(422)
    const rejected = await put({ ...details, tax_id: { type: 'eu_vat', value: ' ' } })
    expect(rejected.status).toBe(422)
  })

  it('gives each team its own Stripe customer, so a member who pays for two never edits one team\'s details from the other', async () => {
    // Acme's owner also owns a second team and subscribes it.
    const second = await Team.create({ name: 'Acme Second Team' })
    await TeamMember.create({ team_id: second.id, user_id: acme.owner.id, role: 'owner', status: 'active' })
    await recordTermsAcceptance(second.id, currentTermsVersion())
    invalidateEntitlements({ type: 'team', id: second.id })
    const asSecond = () => actingAs(acme.owner).withHeaders(teamHeaders(second.id))

    const started = await (await asSecond().post('/api/billing/checkout', { plan: 'mapshq_pro_monthly' })).json() as { data: { id: string } }
    const theirs = String(stripeFake.sessions.get(started.data.id)!.customer)
    expect(theirs).not.toBe(customer)
    const rows = await db.selectFrom('teams').select(['id', 'stripe_id']).where('id', 'in', [acme.team.id, second.id]).execute() as Array<{ id: number, stripe_id: string }>
    expect(Object.fromEntries(rows.map(r => [r.id, r.stripe_id]))).toEqual({ [acme.team.id]: customer, [second.id]: theirs })
    expect(stripeFake.customers.get(theirs)).toMatchObject({ name: 'Acme Second Team', email: acme.owner.email, metadata: { team_id: String(second.id) } })
    // The member has no customer of their own: nothing personal is shared between the teams.
    expect((await db.selectFrom('users').select(['stripe_id']).where('id', '=', acme.owner.id).executeTakeFirst() as { stripe_id: string | null }).stripe_id ?? null).toBeNull()

    expect((await asSecond().put('/api/billing/details', { ...details, name: 'Second GmbH', tax_id: null })).status).toBe(200)
    expect(stripeFake.customers.get(theirs)).toMatchObject({ name: 'Second GmbH' })
    expect(stripeFake.customers.get(customer)).toMatchObject({ name: 'Acme GmbH' })

    const portal = await asSecond().post('/api/billing/portal')
    expect(stripeFake.requests.filter(r => r.path === '/v1/billing_portal/sessions').at(-1)!.body).toMatchObject({ customer: theirs })
    expect(portal.status).toBe(200)
  })

  it('shows a failed payment with Stripe\'s next retry and the invoice to pay', async () => {
    const nextAttempt = Math.floor(Date.now() / 1000) + 3 * 86_400
    const invoice = stripeFake.failPayment(subscriptionId, nextAttempt)
    const { data } = await (await actingAs(acme.owner).get('/api/billing/account')).json() as { data: Record<string, any> }
    expect(data.past_due).toEqual({
      amount_due: invoice.amount_due,
      currency: invoice.currency,
      next_attempt_at: new Date(nextAttempt * 1000).toISOString(),
      hosted_invoice_url: invoice.hosted_invoice_url,
    })
    stripeFake.subscriptions.get(subscriptionId)!.status = 'active'
  })

  it('reports the team\'s usage this month for the dashboard', async () => {
    usageCounter.record(acme.team.id, 'requests', 25)
    clearUsageCache()
    const response = await actingAs(developer).get('/api/usage')
    expect(response.status).toBe(200)
    const body = await response.json() as { plan: string, meters: Array<Record<string, any>>, daily?: unknown[] }
    expect(body.plan).toBe('pro')
    expect(body.meters.find(m => m.meter === 'requests')).toMatchObject({ used: 25, overage: 0 })
    expect(body.daily).toBeUndefined()
    const daily = await (await actingAs(developer).get('/api/usage?daily=1')).json() as { daily: unknown[] }
    expect(Array.isArray(daily.daily)).toBe(true)
  })

  it('renders the page with a confirmation before any plan change, a card fix when payment failed, and the address lookup', async () => {
    const html = await renderTemplate('resources/views/dashboard/billing.stx', { options: await loadStxConfig(process.cwd()) })
    const review = html.slice(html.indexOf('data-billing="change-review"'))
    expect(html).toContain('data-billing="change-review"')
    expect(review).toContain('Confirm the switch')
    expect(review).toContain('Not now')
    expect(html).toContain('/api/billing/plan/preview?plan=')
    // Choosing a paid plan previews it; only the confirmation changes it.
    expect(html.indexOf('/api/billing/plan/preview?plan=')).toBeLessThan(html.indexOf('async function confirmChange'))
    const pastDue = html.slice(html.indexOf('data-billing="past-due"'), html.indexOf('data-billing="plan"'))
    expect(pastDue).toContain('data-billing="update-card"')
    expect(pastDue).toContain('Update your card')
    const lookup = html.slice(html.indexOf('data-billing="address-lookup"'))
    expect(lookup).toContain('Find your address')
    expect(lookup).toContain('No address matches. Type it in below.')
    expect(html).toContain('/api/billing/address/suggest?q=')
  })

  it('shows the account and details only to the team\'s owners and billing members', async () => {
    expect((await actingAs(developer).get('/api/billing/account')).status).toBe(403)
    expect((await actingAs(developer).put('/api/billing/details', details)).status).toBe(403)
    expect((await actingAs(developer).get('/api/billing/address/suggest?q=unter den linden')).status).toBe(403)
    expect((await featureTest().get('/api/billing/account')).status).toBe(401)
    expect((await featureTest().get('/api/usage')).status).toBe(401)
  })
})
