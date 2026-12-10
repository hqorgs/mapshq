import type { StreetDocument } from '../../app/Search/StreetIndex'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { invalidateEntitlements } from '@stacksjs/payments'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { flushUsage } from '../../app/Billing/meter'
import { reportOverage } from '../../app/Billing/overage'
import { clearUsageCache } from '../../app/Billing/usage'
import { streetIndex } from '../../app/Search/engine'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { clearStorableSourcesCache } from '../../app/Search/permanent'
import { reloadCredits } from '../../app/Search/runtime'
import { runBatchJob } from '../../app/Search/batch'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

async function subscribe(teamId: number, priceKey: string, status = 'active'): Promise<void> {
  await db.insertInto('subscriptions').values({
    type: 'default',
    plan: priceKey,
    provider_id: `sub_perm_${teamId}_${status}_${Math.random()}`,
    provider_status: status,
    unit_price: 0,
    provider_type: 'stripe',
    owner_type: 'team',
    owner_id: String(teamId),
  } as never).execute()
  invalidateEntitlements({ type: 'team', id: teamId })
}

const STORABLE_DOC: StreetDocument = {
  id: '88000001',
  kind: 'street',
  name: 'pennsylvania avenue',
  locality: ['washington'],
  region: ['dc'],
  postcodes: ['20500'],
  country: 'US',
  location: { lat: 38.8977, lng: -77.0365 },
  importance: 900,
  display: { street: 'Pennsylvania Avenue NW', locality: 'Washington', region: 'DC', postcode: '20500' },
  source: 'us-storable',
}

const RESTRICTED_DOC: StreetDocument = {
  id: '88000002',
  kind: 'street',
  name: 'pennsylvania street',
  locality: ['washington'],
  region: ['dc'],
  postcodes: ['20501'],
  country: 'US',
  location: { lat: 38.899, lng: -77.035 },
  importance: 850,
  display: { street: 'Pennsylvania Street', locality: 'Washington', region: 'DC', postcode: '20501' },
  source: 'us-restricted',
}

const RESTRICTED_UNIQUE_DOC: StreetDocument = {
  id: '88000003',
  kind: 'street',
  name: 'constitution avenue',
  locality: ['washington'],
  region: ['dc'],
  postcodes: ['20502'],
  country: 'US',
  location: { lat: 38.892, lng: -77.030 },
  importance: 800,
  display: { street: 'Constitution Avenue', locality: 'Washington', region: 'DC', postcode: '20502' },
  source: 'us-restricted',
}

let seq = 0

async function makeTeam(paid: boolean) {
  seq += 1
  const { teamId, projectId } = await testProject(`Permanent ${seq}`)
  if (paid)
    await subscribe(teamId, 'mapshq_pro_monthly')
  const key = await createApiKey({
    owner: { type: 'Project', id: projectId },
    name: `perm-${seq}`,
    kind: 'secret',
    scopes: ['geocode', 'verify', 'batch', 'usage:read'],
  })
  return { teamId, projectId, headers: { 'X-MapsHQ-Key': key.plaintext } }
}

describe('permanent geocoding tier (#144)', () => {
  beforeAll(async () => {
    await freshBillingState('permanent-sample')
    const index = streetIndex()
    if (!(index instanceof MemoryStreetIndex))
      throw new Error('feature tests run on the memory engine')
    await index.createRelease('permanent-tier-test')
    await index.import('permanent-tier-test', [STORABLE_DOC, RESTRICTED_DOC, RESTRICTED_UNIQUE_DOC])
    await index.activate('permanent-tier-test')

    const now = new Date().toISOString()
    await db.insertInto('data_sources').values([
      {
        slug: 'us-storable',
        name: 'US Storable Source',
        country: 'US',
        provider: 'nad',
        tier: 'address',
        attribution_text: 'US Storable Source (CC0)',
        share_alike: false,
        allows_permanent_storage: true,
        status: 'approved',
        created_at: now,
        updated_at: now,
      },
      {
        slug: 'us-restricted',
        name: 'US Restricted Source',
        country: 'US',
        provider: 'osm',
        tier: 'address',
        attribution_text: 'US Restricted Source',
        share_alike: true,
        allows_permanent_storage: false,
        status: 'approved',
        created_at: now,
        updated_at: now,
      },
    ] as never).execute()
    clearStorableSourcesCache()
    reloadCredits()
  }, 60_000)

  beforeEach(() => {
    resetThrottle()
    clearUsageCache()
    clearStorableSourcesCache()
  })

  afterAll(async () => {
    invalidateEntitlements()
    await flushUsage()
  })

  it('refuses permanent=true on a Free plan with 403 and an upgrade URL without counting usage', async () => {
    const free = await makeTeam(false)

    const search = await http.get('/v1/search', { query: { q: 'pennsylvania', permanent: 'true' }, headers: free.headers })
    expect(search.status).toBe(403)
    expect(await search.json()).toMatchObject({
      code: 'plan_not_entitled',
      upgrade_url: config.mapshq.quota.upgradeUrl,
    })

    const retrieve = await http.get('/v1/retrieve/mhq:street:88000001', { query: { permanent: 'true' }, headers: free.headers })
    expect(retrieve.status).toBe(403)
    expect(await retrieve.json()).toMatchObject({ code: 'plan_not_entitled', upgrade_url: config.mapshq.quota.upgradeUrl })

    const verify = await http.post('/v1/verify', {
      body: { line: '1600 Pennsylvania Ave', city: 'Washington', postalCode: '20500', permanent: true },
      headers: free.headers,
    })
    expect(verify.status).toBe(403)
    expect(await verify.json()).toMatchObject({ code: 'plan_not_entitled', upgrade_url: config.mapshq.quota.upgradeUrl })

    const batch = await http.post('/v1/batch', {
      body: { rows: [{ q: 'pennsylvania' }], permanent: true },
      headers: free.headers,
    })
    expect(batch.status).toBe(403)
    expect(await batch.json()).toMatchObject({ code: 'plan_not_entitled', upgrade_url: config.mapshq.quota.upgradeUrl })

    // Zero usage counted on any meter.
    const usage = await (await http.get('/v1/usage', { headers: free.headers })).json() as { meters: Array<{ meter: string, used: number }> }
    for (const m of usage.meters)
      expect(m.used).toBe(0)
  })

  it('serves permanent=true on Pro, filters out non-storable sources, marks results and increments only geocode_permanent', async () => {
    const pro = await makeTeam(true)

    // Default temporary request returns both sources and marks storage as temporary.
    const tempRes = await http.get('/v1/search', { query: { q: 'pennsylvania' }, headers: pro.headers })
    expect(tempRes.status).toBe(200)
    expect(tempRes.headers.get('x-mapshq-storage')).toBe('temporary')
    const tempBody = await tempRes.json() as { storage: string, results: Array<{ properties: Record<string, unknown> }> }
    expect(tempBody.storage).toBe('temporary')
    expect(tempBody.results.map(r => r.properties.source).sort()).toEqual(['us-restricted', 'us-storable'])

    // Permanent request on the same query returns ONLY the storable source, marked permanent.
    const permRes = await http.get('/v1/search', { query: { q: 'pennsylvania', permanent: 'true' }, headers: pro.headers })
    expect(permRes.status).toBe(200)
    expect(permRes.headers.get('x-mapshq-storage')).toBe('permanent')
    const permBody = await permRes.json() as { storage: string, attribution: string, results: Array<{ properties: Record<string, unknown> }> }
    expect(permBody.storage).toBe('permanent')
    expect(permBody.results.length).toBe(1)
    expect(permBody.results[0]!.properties.source).toBe('us-storable')
    expect(permBody.results[0]!.properties.permanent).toBe(true)
    expect(permBody.attribution).toContain('US Storable Source')
    expect(permBody.attribution).not.toContain('US Restricted Source')

    // Retrieve of a non-storable feature with permanent=true never leaks it.
    const blockedRetrieve = await http.get('/v1/retrieve/mhq:street:88000002', { query: { permanent: 'true' }, headers: pro.headers })
    expect(blockedRetrieve.status).toBe(200)
    expect(blockedRetrieve.headers.get('x-mapshq-storage')).toBe('permanent')
    expect((await blockedRetrieve.json() as { results: unknown[] }).results).toEqual([])

    // Retrieve of a storable feature with permanent=true returns it marked permanent.
    const okRetrieve = await http.get('/v1/retrieve/mhq:street:88000001', { query: { permanent: 'true' }, headers: pro.headers })
    expect(okRetrieve.status).toBe(200)
    const okRetrieveBody = await okRetrieve.json() as { storage: string, results: Array<{ properties: Record<string, unknown> }> }
    expect(okRetrieveBody.storage).toBe('permanent')
    expect(okRetrieveBody.results[0]!.properties.permanent).toBe(true)

    // Verify usage meters: 1 temporary search -> requests=1; 3 permanent calls -> geocode_permanent=3; sessions=0.
    const usageRes = await http.get('/v1/usage', { headers: pro.headers })
    expect(usageRes.status).toBe(200)
    const usage = await usageRes.json() as { meters: Array<{ meter: string, used: number, limit: number | null }> }
    const byMeter = Object.fromEntries(usage.meters.map(m => [m.meter, m]))
    expect(byMeter.requests!.used).toBe(1)
    expect(byMeter.geocode_permanent!.used).toBe(3)
    expect(byMeter.geocode_permanent!.limit).toBe(10_000)
    expect(byMeter.sessions!.used).toBe(0)
  })

  it('supports permanent=true on POST /v1/batch and filters non-storable rows', async () => {
    const pro = await makeTeam(true)

    const createRes = await http.post('/v1/batch', {
      body: {
        rows: [
          { q: 'pennsylvania avenue washington' },
          { q: 'constitution avenue washington' },
        ],
        permanent: true,
      },
      headers: pro.headers,
    })
    expect(createRes.status).toBe(202)
    expect(createRes.headers.get('x-mapshq-storage')).toBe('permanent')
    const created = await createRes.json() as { id: string, storage: string }
    expect(created.storage).toBe('permanent')

    await runBatchJob(created.id)
    const dl = await http.get(`/v1/batch/${created.id}/results`, { headers: pro.headers })
    expect(dl.status).toBe(200)
    const lines = (await dl.text()).trim().split('\n').map(l => JSON.parse(l) as { status: string, storage?: string, result: { properties?: Record<string, unknown> } | null })
    expect(lines.length).toBe(2)
    expect(lines[0]!.storage).toBe('permanent')
    expect(lines[0]!.status).toBe('matched')
    expect(lines[0]!.result?.properties?.source).toBe('us-storable')
    expect(lines[0]!.result?.properties?.permanent).toBe(true)
    // Restricted street is filtered out under permanent mode.
    expect(lines[1]!.status).toBe('unmatched')
    expect(lines[1]!.result).toBeNull()

    // Counted only on geocode_permanent (2 rows), zero on requests.
    const usage = await (await http.get('/v1/usage', { headers: pro.headers })).json() as { meters: Array<{ meter: string, used: number }> }
    const byMeter = Object.fromEntries(usage.meters.map(m => [m.meter, m]))
    expect(byMeter.geocode_permanent!.used).toBe(2)
    expect(byMeter.requests!.used).toBe(0)
  })

  it('bills permanent overage on its own Stripe meter separate from standard requests', async () => {
    const pro = await makeTeam(true)
    // Attach a Stripe customer id to the team so overage reporting can send events.
    await db.updateTable('teams').set({ stripe_id: `cus_perm_${seq}` } as never).where('id', '=', pro.teamId).execute()
    // Seed closed-day daily usage exceeding both requests (100,000) and geocode_permanent (10,000).
    const yesterday = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)
    const stamp = new Date().toISOString()
    await db.insertInto('usage_daily').values([
      { team_id: pro.teamId, project_id: pro.projectId, api_key_id: 9001, meter: 'geocode_requests', day: yesterday, source: 'api', count: 100_050, created_at: stamp, updated_at: stamp },
      { team_id: pro.teamId, project_id: pro.projectId, api_key_id: 9001, meter: 'geocode_permanent', day: yesterday, source: 'api', count: 10_025, created_at: stamp, updated_at: stamp },
    ] as never).execute()

    const sent: Array<{ meter: string, quantity: number }> = []
    const results = await reportOverage({
      report: async (_customer, meter, quantity) => {
        sent.push({ meter, quantity })
      },
    })

    const teamDays = results.filter(r => r.teamId === pro.teamId && r.status === 'reported')
    expect(teamDays.find(d => d.meter === 'requests')?.quantity).toBe(50)
    expect(teamDays.find(d => d.meter === 'geocode_permanent')?.quantity).toBe(25)
    expect(sent).toContainEqual({ meter: 'mapshq_requests', quantity: 50 })
    expect(sent).toContainEqual({ meter: 'mapshq_geocode_permanent', quantity: 25 })
  })

  it('rejects invalid permanent parameter values with 400 invalid_parameter', async () => {
    const pro = await makeTeam(true)
    const res = await http.get('/v1/search', { query: { q: 'pennsylvania', permanent: 'maybe' }, headers: pro.headers })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'invalid_parameter', param: 'permanent' })
  })
})
