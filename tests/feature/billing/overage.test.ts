import type { UsageReporter } from '@stacksjs/payments'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { databaseUsageReportLedger, ensureBillingMeter, invalidateEntitlements, memoryUsageReportLedger, stripe } from '@stacksjs/payments'
import type { ReportOverageOptions } from '../../../app/Billing/overage'
import { reportOverage, settleMs } from '../../../app/Billing/overage'
import { freshBillingState } from '../../fixtures/billing'
import { testProject } from '../../fixtures/keys'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }

/**
 * Overage billing (#79): a paid team's units past its allowance reach Stripe
 * as meter events on the plan's overage meter, one per closed day, each
 * billed once however often or concurrently the job runs.
 */

type Plan = { key: string, limits: Record<string, number | null> }
const plan = (key: string): Plan => (config.saas as unknown as { plans: Plan[] }).plans.find(p => p.key === key)!
const LIMIT = 10
const NOW = new Date('2026-12-10T05:00:00Z')

/** A Stripe stand-in: one event per identifier, as Stripe keeps them. */
function fakeStripe(): { report: UsageReporter, events: Map<string, { customer: string, meter: string, quantity: number, timestamp: string }> } {
  const events = new Map<string, { customer: string, meter: string, quantity: number, timestamp: string }>()
  return {
    events,
    report: async (customer, meter, quantity, options) => {
      if (!events.has(options.idempotencyKey!))
        events.set(options.idempotencyKey!, { customer: String(customer), meter, quantity, timestamp: options.timestamp!.toISOString() })
    },
  }
}

/**
 * Invoicing for an ended subscription, as the framework's invoiceOverageSlice
 * and invoicePendingOverage do it: a slice is billed once through the shared
 * ledger, and the pending items go on an invoice.
 */
function fakeInvoicing() {
  const items: Array<{ customer: string, meter: string, quantity: number, price: string, day?: string }> = []
  const invoices: Array<{ customer: string, metadata: Record<string, string> }> = []
  const invoice: NonNullable<ReportOverageOptions['invoice']> = async (slice, options, ledger) => {
    const id = `invoice:${String(slice.customer)}:${slice.meter}:${slice.slice}`
    if (await ledger!.has(id))
      return { reported: 0, skipped: true, items: [] }
    const quantity = Math.max(0, slice.usedThrough - slice.limit!) - Math.max(0, slice.usedBefore - slice.limit!)
    if (quantity > 0)
      items.push({ customer: String(slice.customer), meter: slice.meter, quantity, price: String(options.price), day: options.metadata?.day })
    await ledger!.add(id, quantity)
    return { reported: quantity, skipped: false, items: quantity > 0 ? [`ii_${items.length}`] : [] }
  }
  const invoicePending: NonNullable<ReportOverageOptions['invoicePending']> = async (customer, options) => {
    invoices.push({ customer: String(customer), metadata: options?.metadata ?? {} })
    return null
  }
  return { items, invoices, invoice, invoicePending }
}

let seq = 0

/** A team on `planKey` with its own Stripe customer `stripeId`, paid for by a member, or a Free team. */
async function team(planKey: 'pro' | 'free', stripeId: string | null = `cus_overage_${seq + 1}`): Promise<number> {
  seq += 1
  const { teamId } = await testProject(`Overage ${seq}`)
  if (planKey !== 'free') {
    const payer = await User.create({ name: `Payer ${seq}`, email: `payer${seq}@example.test`, password: 'correct horse battery staple' })
    if (stripeId)
      await db.updateTable('teams').set({ stripe_id: stripeId } as never).where('id', '=', teamId).execute()
    await db.insertInto('subscriptions').values({
      type: 'default', plan: 'mapshq_pro_monthly', provider_id: `sub_overage_${seq}`, provider_status: 'active', unit_price: 0,
      provider_type: 'stripe', owner_type: 'team', owner_id: String(teamId), user_id: Number(payer.id),
    } as never).execute()
  }
  invalidateEntitlements({ type: 'team', id: teamId })
  return teamId
}

/** Units on a day, as the daily counter's flush writes them. */
async function used(teamId: number, day: string, meter: string, count: number, keyId = 1): Promise<void> {
  await db.insertInto('usage_daily').values({ team_id: teamId, project_id: 1, api_key_id: teamId * 100 + keyId, meter, day, count } as never).execute()
}

describe('overage billing (#79)', () => {
  let before: Record<string, number | null> = {}

  beforeAll(async () => {
    await freshBillingState('overage-sample')
    before = { ...plan('pro').limits }
    Object.assign(plan('pro').limits, { sessions: LIMIT, requests: LIMIT })
    invalidateEntitlements()
  }, 60_000)

  afterAll(() => {
    Object.assign(plan('pro').limits, before)
    invalidateEntitlements()
  })

  it('reports each closed day\'s units past the allowance on the plan\'s overage meter', async () => {
    const t = await team('pro')
    await used(t, '2026-11-29', 'geocode_requests', 4)
    await used(t, '2026-11-30', 'geocode_requests', 20) // November: 24 of 10, 14 over
    await used(t, '2026-12-01', 'geocode_requests', 6) // December starts again
    await used(t, '2026-12-02', 'geocode_requests', 3)
    await used(t, '2026-12-02', 'reverse_requests', 4, 2) // through 13: 3 over
    await used(t, '2026-12-03', 'suggest_sessions', 12) // sessions are their own allowance: 2 over
    await used(t, '2026-12-10', 'geocode_requests', 100) // today: not closed

    const stripeFake = fakeStripe()
    const ledger = memoryUsageReportLedger()
    const days = await reportOverage({ now: NOW, report: stripeFake.report, ledger })
    expect(days.filter(d => d.quantity > 0).map(d => [d.meter, d.day, d.quantity, d.status])).toEqual([
      ['sessions', '2026-12-03', 2, 'reported'],
      ['requests', '2026-11-30', 14, 'reported'],
      ['requests', '2026-12-02', 3, 'reported'],
    ])
    expect([...stripeFake.events.values()]).toEqual([
      { customer: `cus_overage_${seq}`, meter: 'mapshq_sessions', quantity: 2, timestamp: '2026-12-03T23:59:59.000Z' },
      { customer: `cus_overage_${seq}`, meter: 'mapshq_requests', quantity: 14, timestamp: '2026-11-30T23:59:59.000Z' },
      { customer: `cus_overage_${seq}`, meter: 'mapshq_requests', quantity: 3, timestamp: '2026-12-02T23:59:59.000Z' },
    ])

    // Running again reports nothing; the next day's units are reported once it closes.
    expect(await reportOverage({ now: NOW, report: stripeFake.report, ledger })).toEqual([])
    await used(t, '2026-12-09', 'geocode_requests', 5)
    expect((await reportOverage({ now: NOW, report: stripeFake.report, ledger })).map(d => [d.day, d.quantity])).toEqual([['2026-12-09', 5]])
  })

  it('waits until a day\'s units are written everywhere before reporting it', async () => {
    const t = await team('pro')
    await used(t, '2026-12-03', 'geocode_requests', 15)
    const stripeFake = fakeStripe()
    const ledger = memoryUsageReportLedger()
    const justAfterMidnight = new Date(Date.parse('2026-12-04T00:00:00Z') + settleMs() - 1000)
    expect((await reportOverage({ now: justAfterMidnight, report: stripeFake.report, ledger })).filter(d => d.teamId === t)).toEqual([])
    const settled = new Date(Date.parse('2026-12-04T00:00:00Z') + settleMs() + 1000)
    expect((await reportOverage({ now: settled, report: stripeFake.report, ledger })).filter(d => d.teamId === t).map(d => d.quantity)).toEqual([5])
  })

  it('never reports a Free team, which is refused at the allowance instead', async () => {
    const t = await team('free')
    await used(t, '2026-12-02', 'geocode_requests', 50_000)
    const stripeFake = fakeStripe()
    const days = await reportOverage({ now: NOW, report: stripeFake.report, ledger: memoryUsageReportLedger() })
    expect(days.filter(d => d.teamId === t)).toEqual([])
  })

  it('names a paid team without a Stripe customer, without recording the day', async () => {
    const t = await team('pro', null)
    await used(t, '2026-12-02', 'geocode_requests', 30)
    const stripeFake = fakeStripe()
    const ledger = memoryUsageReportLedger()
    const days = (await reportOverage({ now: NOW, report: stripeFake.report, ledger })).filter(d => d.teamId === t)
    expect(days).toEqual([{ teamId: t, meter: 'requests', day: '2026-12-02', quantity: 0, status: 'no_customer' }])
    // Nothing was recorded: once the team has a customer, the day is billed.
    expect((await reportOverage({ now: NOW, report: stripeFake.report, ledger })).filter(d => d.teamId === t)).toEqual(days)
  })

  it('retries a refused report on the next run', async () => {
    const t = await team('pro')
    await used(t, '2026-12-05', 'geocode_requests', 12)
    const stripeFake = fakeStripe()
    const ledger = memoryUsageReportLedger()
    const refused: UsageReporter = async () => { throw new Error('Stripe is having a moment') }
    const failed = (await reportOverage({ now: NOW, report: refused, ledger })).filter(d => d.teamId === t)
    expect(failed).toEqual([{ teamId: t, meter: 'requests', day: '2026-12-05', quantity: 0, status: 'failed', error: 'Stripe is having a moment' }])
    const retried = (await reportOverage({ now: NOW, report: stripeFake.report, ledger })).filter(d => d.teamId === t)
    expect(retried.map(d => [d.day, d.quantity, d.status])).toEqual([['2026-12-05', 2, 'reported']])
  })

  it('bills each day once when two runs report at the same time, with the database ledger', async () => {
    const t = await team('pro')
    await used(t, '2026-12-06', 'geocode_requests', 17)
    const stripeFake = fakeStripe()
    const runs = await Promise.all([
      reportOverage({ now: NOW, report: stripeFake.report, ledger: databaseUsageReportLedger() }),
      reportOverage({ now: NOW, report: stripeFake.report, ledger: databaseUsageReportLedger() }),
    ])
    expect(runs.flat().filter(d => d.status === 'failed')).toEqual([])
    const mine = [...stripeFake.events.values()].filter(e => e.customer === `cus_overage_${seq}`)
    expect(mine).toEqual([{ customer: `cus_overage_${seq}`, meter: 'mapshq_requests', quantity: 7, timestamp: '2026-12-06T23:59:59.000Z' }])
    // And later runs skip it.
    expect((await reportOverage({ now: NOW, report: stripeFake.report, ledger: databaseUsageReportLedger() })).filter(d => d.teamId === t)).toEqual([])
  })

  it('invoices closed-day overage from a recently ended subscription up to its end date, which Stripe would no longer meter', async () => {
    const t = await team('pro')
    await db.updateTable('subscriptions')
      .set({ provider_status: 'canceled', ends_at: '2026-12-04 18:00:00' } as never)
      .where('owner_type', '=', 'team')
      .where('owner_id', '=', String(t))
      .execute()
    invalidateEntitlements({ type: 'team', id: t })
    await used(t, '2026-12-03', 'geocode_requests', 15) // before end: 5 over
    await used(t, '2026-12-04', 'suggest_sessions', 13) // the day it ended: 3 over
    await used(t, '2026-12-06', 'geocode_requests', 20) // after end: not billed
    const stripeFake = fakeStripe()
    const invoicing = fakeInvoicing()
    const ledger = memoryUsageReportLedger()
    const run = async () => (await reportOverage({ now: NOW, report: stripeFake.report, ledger, invoice: invoicing.invoice, invoicePending: invoicing.invoicePending })).filter(d => d.teamId === t)
    expect((await run()).map(d => [d.meter, d.day, d.quantity, d.status])).toEqual([
      ['sessions', '2026-12-04', 3, 'invoiced'],
      ['requests', '2026-12-03', 5, 'invoiced'],
    ])
    // A meter event now would be billed on no invoice: none is sent.
    expect([...stripeFake.events.values()].filter(e => e.customer === `cus_overage_${seq}`)).toEqual([])
    expect(invoicing.items).toEqual([
      { customer: `cus_overage_${seq}`, meter: 'mapshq_sessions', quantity: 3, price: 'mapshq_pro_sessions_overage', day: '2026-12-04' },
      { customer: `cus_overage_${seq}`, meter: 'mapshq_requests', quantity: 5, price: 'mapshq_pro_requests_overage', day: '2026-12-03' },
    ])
    const subscriptionId = String((await db.selectFrom('subscriptions').select(['id']).where('owner_id', '=', String(t)).executeTakeFirst() as { id: number }).id)
    expect(invoicing.invoices).toEqual([{ customer: `cus_overage_${seq}`, metadata: { team_id: String(t), subscription_id: subscriptionId } }])

    // Running again bills nothing twice, and invoices anything a crashed run left pending.
    expect(await run()).toEqual([])
    expect(invoicing.items).toHaveLength(2)
    expect(invoicing.invoices).toHaveLength(2)
  })

  it('never invoices a team whose subscription is still running', async () => {
    const t = await team('pro')
    await used(t, '2026-12-03', 'geocode_requests', 15)
    const invoicing = fakeInvoicing()
    const days = (await reportOverage({ now: NOW, report: fakeStripe().report, ledger: memoryUsageReportLedger(), invoice: invoicing.invoice, invoicePending: invoicing.invoicePending })).filter(d => d.teamId === t)
    expect(days.map(d => [d.day, d.quantity, d.status])).toEqual([['2026-12-03', 5, 'reported']])
    expect(invoicing.items.filter(i => i.customer === `cus_overage_${seq}`)).toEqual([])
    expect(invoicing.invoices.filter(i => i.customer === `cus_overage_${seq}`)).toEqual([])
  })
})

/**
 * Against Stripe test mode, when a real test key is configured
 * (STRIPE_SECRET_KEY=sk_test_...): the overage reaches the customer's meter.
 * tests/setup.ts sets a placeholder key otherwise, and this is skipped.
 */
const testKey = String(Bun.env.STRIPE_SECRET_KEY ?? '')
const liveStripe = testKey.startsWith('sk_test_') && testKey !== 'sk_test_fake_key_for_testing'

describe.skipIf(!liveStripe)('overage billing in Stripe test mode (#79)', () => {
  it('lands on the customer\'s overage meter', async () => {
    await freshBillingState('overage-stripe-sample')
    const pro = plan('pro')
    const limits = { ...pro.limits }
    Object.assign(pro.limits, { requests: LIMIT })
    invalidateEntitlements()
    try {
      const meter = await ensureBillingMeter({ eventName: 'mapshq_requests', displayName: 'MapsHQ requests' })
      const customer = await stripe.customers.create({ description: 'MapsHQ overage test' })
      const t = await team('pro', customer.id)
      const yesterday = new Date(Date.now() - 86_400_000 - settleMs())
      const day = yesterday.toISOString().slice(0, 10)
      await used(t, day, 'geocode_requests', LIMIT + 7)
      const days = (await reportOverage({ ledger: memoryUsageReportLedger() })).filter(d => d.teamId === t)
      expect(days.map(d => [d.quantity, d.status])).toContainEqual([7, 'reported'])

      // Stripe aggregates meter events asynchronously.
      const start = Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000)
      let total = 0
      for (let attempt = 0; attempt < 30 && total < 7; attempt++) {
        await Bun.sleep(2000)
        const summaries = await stripe.billing.meters.listEventSummaries(meter.id, { customer: customer.id, start_time: start, end_time: start + 2 * 86_400 })
        total = summaries.data.reduce((sum, s) => sum + Number(s.aggregated_value), 0)
      }
      expect(total).toBe(7)
      await stripe.customers.del(customer.id)
    }
    finally {
      Object.assign(pro.limits, limits)
      invalidateEntitlements()
    }
  }, 120_000)
})
