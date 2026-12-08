import { afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { invalidateEntitlements } from '@stacksjs/payments'
import { refreshDatabase } from '@stacksjs/testing/database'
import { entitlementsFor, hasFeature, PlanConfigError } from '../../../app/Billing/entitlements'
import { testProject } from '../../fixtures/keys'

type Plan = { key: string, free?: boolean, limits: Record<string, number | null>, features?: string[], overage?: Record<string, unknown> }

const plans = (): Plan[] => (config.saas as unknown as { plans: Plan[] }).plans
const plan = (key: string): Plan => {
  const found = plans().find(p => p.key === key)
  if (!found)
    throw new Error(`config/saas.ts has no "${key}" plan`)
  return found
}

let teamId = 0
let subscriptionSeq = 0

async function subscribe(team: number, priceKey: string, status = 'active'): Promise<void> {
  subscriptionSeq += 1
  await db.insertInto('subscriptions').values({
    type: 'default',
    plan: priceKey,
    provider_id: `sub_test_${subscriptionSeq}`,
    provider_status: status,
    unit_price: 0,
    provider_type: 'stripe',
    owner_type: 'team',
    owner_id: String(team),
  } as never).execute()
  invalidateEntitlements({ type: 'team', id: team })
}

describe('team entitlements (#76)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    teamId = (await testProject('Entitlements')).teamId
  })

  afterEach(async () => {
    await db.deleteFrom('subscriptions').execute()
    invalidateEntitlements()
  })

  it('puts a team with no subscription on the Free plan', async () => {
    const free = plan('free')
    const granted = await entitlementsFor(teamId)
    expect(granted).toMatchObject({
      plan: 'free',
      status: 'free',
      allowance: { sessions: free.limits.sessions, requests: free.limits.requests },
      ratePerSecond: free.limits.ratePerSecond,
      seats: free.limits.seats,
      postcodeAddresses: free.limits.postcodeAddresses,
      overage: false,
      unbranded: false,
      features: [],
    })
    expect(hasFeature(granted, 'ipGeolocation')).toBe(false)
    expect(granted.periodStart).toBeInstanceOf(Date)
    expect(granted.periodEnd!.getTime()).toBeGreaterThan(granted.periodStart!.getTime())
  })

  it('reads a paid plan from the team subscription, by price key', async () => {
    const pro = plan('pro')
    await subscribe(teamId, 'mapshq_pro_monthly')
    expect(await entitlementsFor({ id: teamId })).toMatchObject({
      plan: 'pro',
      status: 'active',
      allowance: { sessions: pro.limits.sessions, requests: pro.limits.requests },
      ratePerSecond: pro.limits.ratePerSecond,
      seats: pro.limits.seats,
      postcodeAddresses: pro.limits.postcodeAddresses,
      overage: true,
      unbranded: true,
      features: pro.features,
    })
    expect(hasFeature(await entitlementsFor(teamId), 'ipGeolocation')).toBe(true)
  })

  it('opens every plan feature to an internal account (#113), and nothing else to Free', () => {
    expect(hasFeature({ features: [], internal: true }, 'ipGeolocation')).toBe(true)
    expect(hasFeature({ features: ['unbranded'], internal: false }, 'ipGeolocation')).toBe(false)
    expect(hasFeature({ features: ['unbranded', 'ipGeolocation'], internal: false }, 'ipGeolocation')).toBe(true)
  })

  it('caps yearly paid plans at their monthly allowance because they carry no overage meter', async () => {
    const pro = plan('pro')
    await subscribe(teamId, 'mapshq_pro_yearly')
    expect(await entitlementsFor({ id: teamId })).toMatchObject({
      plan: 'pro',
      status: 'active',
      allowance: { sessions: pro.limits.sessions, requests: pro.limits.requests },
      ratePerSecond: pro.limits.ratePerSecond,
      seats: pro.limits.seats,
      overage: false,
      unbranded: true,
    })
  })

  it('reports a trial as trialing, and ignores a cancelled subscription', async () => {
    await subscribe(teamId, 'mapshq_business_monthly', 'trialing')
    expect(await entitlementsFor(teamId)).toMatchObject({ plan: 'business', status: 'trialing' })
    await db.deleteFrom('subscriptions').execute()
    await subscribe(teamId, 'mapshq_business_monthly', 'canceled')
    expect((await entitlementsFor(teamId)).plan).toBe('free')
  })

  it('takes every number from config/saas.ts, so a config change changes enforcement', async () => {
    const free = plan('free')
    const before = { ...free.limits }
    try {
      free.limits.ratePerSecond = 3
      free.limits.requests = 42
      free.limits.seats = null
      invalidateEntitlements()
      expect(await entitlementsFor(teamId)).toMatchObject({ ratePerSecond: 3, allowance: { requests: 42 }, seats: null })
    }
    finally {
      Object.assign(free.limits, before)
      invalidateEntitlements()
    }
  })

  it('refuses a plan without a rate limit instead of granting an unlimited one', async () => {
    const free = plan('free')
    const before = { ...free.limits }
    try {
      delete free.limits.ratePerSecond
      invalidateEntitlements()
      await expect(entitlementsFor(teamId)).rejects.toBeInstanceOf(PlanConfigError)
    }
    finally {
      Object.assign(free.limits, before)
      invalidateEntitlements()
    }
  })

  it('every plan names the limits the API reads', () => {
    for (const p of plans()) {
      for (const limit of ['sessions', 'requests', 'ratePerSecond', 'seats'])
        expect(p.limits).toHaveProperty(limit)
    }
    expect(plans().filter(p => p.free).map(p => p.key)).toEqual(['free'])
  })
})
