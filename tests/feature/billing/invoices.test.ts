import type { FakeStripe } from '../../fixtures/stripe'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { invalidateEntitlements } from '@stacksjs/payments'
import { actingAs, featureTest, http } from '@stacksjs/testing'
import { usageCounter } from '../../../app/Billing/meter'
import { clearUsageCache } from '../../../app/Billing/usage'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { freshBillingState } from '../../fixtures/billing'
import { startFakeStripe } from '../../fixtures/stripe'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * Invoices (#82): the team's invoice history from the Stripe customer that
 * pays for it, a page at a time, and the next invoice as Stripe previews it
 * with MapsHQ's projected overage. Another team's invoices are never shown.
 */

type Plan = { key: string, limits: Record<string, number | null> }
const plan = (key: string): Plan => (config.saas as unknown as { plans: Plan[] }).plans.find(p => p.key === key)!

let stripeFake: FakeStripe
let customer: string

async function member(role: string, teamId: number, name: string) {
  const user = await User.create({ name, email: `${name.toLowerCase()}@invoices.test`, password: 'correct horse battery staple' })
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

/** Subscribe the team to Pro monthly through checkout and the webhook, as paying does. */
async function subscribe(owner: { id: number }): Promise<{ subscription: Record<string, any>, customer: string }> {
  const started = await (await actingAs(owner).post('/api/billing/checkout', { plan: 'mapshq_pro_monthly' })).json() as { data: { id: string } }
  const subscription = stripeFake.completeCheckout(started.data.id)
  const session = stripeFake.sessions.get(started.data.id)!
  const event = stripeFake.signedEvent('checkout.session.completed', { id: session.id, object: 'checkout.session', mode: 'subscription', subscription: subscription.id, customer: session.customer })
  expect((await http.post('/webhooks/payments', { body: event.body, headers: event.headers })).status).toBeLessThan(300)
  return { subscription, customer: String(session.customer) }
}

describe('invoices (#82)', () => {
  let acme: Awaited<ReturnType<typeof teamWith>>
  let other: Awaited<ReturnType<typeof teamWith>>
  let developer: { id: number }
  let subscriptionId: string
  let limitsBefore: Record<string, number | null>

  beforeAll(async () => {
    await freshBillingState('invoices-sample')
    stripeFake = startFakeStripe()
    limitsBefore = { ...plan('pro').limits }
    acme = await teamWith('Acme Invoices')
    other = await teamWith('Other Invoices')
    developer = await member('member', acme.team.id, 'InvoiceDeveloper')
  }, 60_000)

  afterAll(() => {
    Object.assign(plan('pro').limits, limitsBefore)
    invalidateEntitlements()
    stripeFake.stop()
  })

  it('lists nothing for a team that never subscribed', async () => {
    const response = await actingAs(acme.owner).get('/api/billing/invoices')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ data: [], has_more: false })
    expect(await (await actingAs(acme.owner).get('/api/billing/invoices/upcoming')).json()).toEqual({ data: null })
  })

  it('lists the paying customer\'s invoices newest first, a page at a time, without drafts', async () => {
    ;({ customer, subscription: { id: subscriptionId } } = await subscribe(acme.owner) as any)
    const first = stripeFake.addInvoice(customer, { total_taxes: [{ amount: 551 }], total: 3451, amount_due: 3451, amount_paid: 3451 })
    const second = stripeFake.addInvoice(customer)
    stripeFake.addInvoice(customer, { status: 'draft' })
    const third = stripeFake.addInvoice(customer, { status: 'open', amount_paid: 0 })

    const page1 = await (await actingAs(acme.owner).get('/api/billing/invoices?limit=2')).json() as { data: any[], has_more: boolean }
    // The draft took one of the two places Stripe returned; it is not shown.
    expect(page1.data.map(i => i.id)).toEqual([third.id])
    expect(page1.has_more).toBe(true)
    expect(page1.data[0]).toMatchObject({ status: 'open', amount_due: 2900, amount_paid: 0, currency: 'usd', hosted_invoice_url: expect.stringContaining(third.id), invoice_pdf: expect.stringContaining('/pdf') })

    const all = await (await actingAs(acme.owner).get('/api/billing/invoices')).json() as { data: any[], has_more: boolean }
    expect(all.data.map(i => i.id)).toEqual([third.id, second.id, first.id])
    expect(all.has_more).toBe(false)
    expect(all.data[2]).toMatchObject({ number: first.number, subtotal: 2900, tax: 551, total: 3451 })
    expect(Date.parse(all.data[2].created)).toBeGreaterThan(0)

    const page2 = await (await actingAs(acme.owner).get(`/api/billing/invoices?limit=2&starting_after=${second.id}`)).json() as { data: any[] }
    expect(page2.data.map(i => i.id)).toEqual([first.id])
  })

  it('validates the page parameters', async () => {
    expect((await actingAs(acme.owner).get('/api/billing/invoices?limit=0')).status).toBe(422)
    expect((await actingAs(acme.owner).get('/api/billing/invoices?limit=101')).status).toBe(422)
    expect((await actingAs(acme.owner).get('/api/billing/invoices?starting_after=cus_1')).status).toBe(422)
  })

  it('shows invoices only to the team\'s owners and billing members, and never another team\'s', async () => {
    expect((await actingAs(developer).get('/api/billing/invoices')).status).toBe(403)
    expect((await actingAs(developer).get('/api/billing/invoices/upcoming')).status).toBe(403)
    expect((await featureTest().get('/api/billing/invoices')).status).toBe(401)

    // The other team pays with its own customer and sees only its own invoices.
    const theirs = await subscribe(other.owner)
    const own = stripeFake.addInvoice(theirs.customer)
    const seen = await (await actingAs(other.owner).get('/api/billing/invoices')).json() as { data: any[] }
    expect(seen.data.map(i => i.id)).toEqual([own.id])
    const acmeSeen = await (await actingAs(acme.owner).get('/api/billing/invoices')).json() as { data: any[] }
    expect(acmeSeen.data.map(i => i.id)).not.toContain(own.id)
  })

  it('previews the next invoice with the overage reported so far and the overage projected to the period\'s end', async () => {
    Object.assign(plan('pro').limits, { sessions: 10, requests: 10 })
    invalidateEntitlements()
    usageCounter.record(acme.team.id, 'requests', 40)
    clearUsageCache()
    stripeFake.previews.set(subscriptionId, {
      currency: 'usd',
      total: 3200,
      lines: { object: 'list', data: [
        { description: 'MapsHQ Pro', amount: 2900, currency: 'usd', quantity: 1, pricing: { price_details: { price: 'price_mapshq_pro_monthly' } }, price: { id: 'price_mapshq_pro_monthly', recurring: { usage_type: 'licensed' } } },
        { description: 'Requests overage', amount: 300, currency: 'usd', quantity: 4000, pricing: { price_details: { price: 'price_mapshq_pro_requests_overage' } }, price: { id: 'price_mapshq_pro_requests_overage', recurring: { usage_type: 'metered' } } },
      ] },
    })

    const response = await actingAs(acme.owner).get('/api/billing/invoices/upcoming')
    expect(response.status).toBe(200)
    const { data } = await response.json() as { data: Record<string, any> }
    expect(data).toMatchObject({ plan: 'pro', price: 'mapshq_pro_monthly', currency: 'usd', total: 3200, ends_at: null })
    expect(data.usage_lines).toEqual([{ description: 'Requests overage', price: 'price_mapshq_pro_requests_overage', quantity: 4000, amount: 300 }])

    const requests = data.overage.find((m: any) => m.meter === 'requests')
    expect(requests).toMatchObject({ used: 40, limit: 10, units: 30, cents_per_unit: 0.075 })
    expect(requests.projected_units).toBeGreaterThanOrEqual(30)
    expect(requests.projected_amount).toBe(Math.round(requests.projected_units * 0.075))
    const projected = data.overage.reduce((sum: number, m: any) => sum + m.projected_amount, 0)
    expect(data.estimated_total).toBe(3200 - 300 + projected)

    const preview = stripeFake.requests.find(r => r.path === '/v1/invoices/create_preview')!
    expect(preview.body).toMatchObject({ customer, subscription: subscriptionId })
  })

  it('has no upcoming invoice once the subscription is cancelled at the period\'s end', async () => {
    expect((await actingAs(acme.owner).post('/api/billing/cancel', {})).status).toBeLessThan(300)
    expect(await (await actingAs(acme.owner).get('/api/billing/invoices/upcoming')).json()).toEqual({ data: null })
    // Past invoices stay visible.
    expect(((await (await actingAs(acme.owner).get('/api/billing/invoices')).json()) as { data: unknown[] }).data).toHaveLength(3)
  })
})
