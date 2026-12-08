import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { invalidateEntitlements } from '@stacksjs/payments'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { flushUsage } from '../../app/Billing/meter'
import { invalidateOverlayPresence, isOverlayPresenceCached } from '../../app/Search/Overlay/OverlayLookup'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

type Plan = { key: string, limits: Record<string, number | null> }
const plan = (key: string): Plan => (config.saas as unknown as { plans: Plan[] }).plans.find(p => p.key === key)!

let seq = 0

async function makeProjectKeys(name: string) {
  seq += 1
  const { teamId, projectId } = await testProject(`${name} ${seq}`)
  const secret = await createApiKey({ owner: { type: 'Project', id: projectId }, name: `sk-${seq}`, kind: 'secret', scopes: ['geocode'] })
  const pub = await createApiKey({
    owner: { type: 'Project', id: projectId },
    name: `pk-${seq}`,
    kind: 'publishable',
    scopes: ['geocode'],
    allowedOrigins: ['https://example.test'],
  })
  return {
    teamId,
    projectId,
    secretHeaders: { 'X-MapsHQ-Key': secret.plaintext },
    pubHeaders: { 'X-MapsHQ-Key': pub.plaintext, Origin: 'https://example.test' },
  }
}

describe('private address overlays (#153)', () => {
  let freeLimitBefore: number | null = 100

  beforeAll(async () => {
    await freshBillingState('overlays-sample')
    freeLimitBefore = plan('free').limits.overlayPlaces ?? 100
  }, 60_000)

  beforeEach(() => {
    resetThrottle()
    invalidateOverlayPresence()
  })

  afterAll(async () => {
    plan('free').limits.overlayPlaces = freeLimitBefore
    invalidateEntitlements()
    await flushUsage()
  })

  it('returns an overlay for its own project keys (suggest and search) and never for another project', async () => {
    const a = await makeProjectKeys('Overlay A')
    const b = await makeProjectKeys('Overlay B')

    // Create an overlay in Project A with a secret key.
    const createRes = await http.post('/v1/overlays', {
      body: {
        label: 'Acme Distribution Hub',
        aliases: ['North Depot', 'WH-42'],
        house_number: '900',
        street: 'Logistics Parkway',
        city: 'Austin',
        region: 'TX',
        postcode: '78701',
        country: 'US',
        lat: 30.2672,
        lng: -97.7431,
      },
      headers: a.secretHeaders,
    })
    expect(createRes.status).toBe(201)
    const created = await createRes.json() as { place: { id: string, label: string } }
    expect(created.place.id).toStartWith('ovl_')

    // Project A's suggest and search return the overlay with source: 'overlay' (including with a publishable key).
    const suggestA = await http.get('/v1/suggest', { query: { q: 'Acme Dist' }, headers: a.pubHeaders })
    expect(suggestA.status).toBe(200)
    const bodyA = await suggestA.json() as { results: Array<{ id: string, properties: Record<string, unknown> }> }
    expect(bodyA.results[0]!.properties.source).toBe('overlay')
    expect(bodyA.results[0]!.properties.name).toBe('Acme Distribution Hub')
    expect(bodyA.results[0]!.id).toBe(`mhq:overlay:${created.place.id}`)

    // Alias lookup works too.
    const aliasA = await http.get('/v1/search', { query: { q: 'North Dep' }, headers: a.secretHeaders })
    expect(aliasA.status).toBe(200)
    const aliasBodyA = await aliasA.json() as { results: Array<{ properties: Record<string, unknown> }> }
    expect(aliasBodyA.results[0]!.properties.source).toBe('overlay')

    // Project B NEVER sees Project A's overlay.
    const suggestB = await http.get('/v1/suggest', { query: { q: 'Acme Dist' }, headers: b.secretHeaders })
    expect(suggestB.status).toBe(200)
    const bodyB = await suggestB.json() as { results: Array<{ properties: Record<string, unknown> }> }
    expect(bodyB.results.some(r => r.properties.source === 'overlay')).toBe(false)
    // Project B's empty presence is cached so subsequent requests skip the DB.
    expect(isOverlayPresenceCached(b.projectId)).toBe(true)

    // Project B cannot update or delete Project A's overlay (404).
    expect((await http.delete(`/v1/overlays/${created.place.id}`, { headers: b.secretHeaders })).status).toBe(404)

    // Deleting from Project A removes it from suggest immediately.
    expect((await http.delete(`/v1/overlays/${created.place.id}`, { headers: a.secretHeaders })).status).toBe(204)
    const afterDelete = await http.get('/v1/suggest', { query: { q: 'Acme Dist' }, headers: a.secretHeaders })
    const afterBody = await afterDelete.json() as { results: Array<{ properties: Record<string, unknown> }> }
    expect(afterBody.results.some(r => r.properties.source === 'overlay')).toBe(false)
  })

  it('refuses publishable keys on overlay management endpoints', async () => {
    const a = await makeProjectKeys('Overlay Pub')
    const res = await http.post('/v1/overlays', {
      body: { label: 'Blocked', lat: 30.2, lng: -97.7 },
      headers: a.pubHeaders,
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'scope_not_allowed' })
  })

  it('supports CSV bulk import, update and enforces the plan row limit with upgrade_url', async () => {
    const a = await makeProjectKeys('Overlay Limit')
    plan('free').limits.overlayPlaces = 2
    invalidateEntitlements()

    const csv = [
      'label,lat,lng,country,city,aliases',
      'Site Alpha,40.7128,-74.006,US,New York,Alpha Hub',
      'Site Beta,34.0522,-118.2437,US,Los Angeles,Beta Hub',
    ].join('\n')

    const imp = await http.post('/v1/overlays/import', {
      body: { csv },
      headers: a.secretHeaders,
    })
    expect(imp.status).toBe(200)
    expect(await imp.json()).toEqual({ imported: 2, updated: 0, total: 2 })

    // Third overlay exceeds plan limit (2) -> 429 quota_exceeded with upgrade_url.
    const over = await http.post('/v1/overlays', {
      body: { label: 'Site Gamma', lat: 41.8781, lng: -87.6298, country: 'US' },
      headers: a.secretHeaders,
    })
    expect(over.status).toBe(429)
    expect(await over.json()).toMatchObject({
      code: 'quota_exceeded',
      upgrade_url: config.mapshq.quota.upgradeUrl,
    })

    // Updating an existing overlay succeeds and changes the searchable label.
    const listed = await (await http.get('/v1/overlays', { headers: a.secretHeaders })).json() as { places: Array<{ id: string, label: string }> }
    expect(listed.places.length).toBe(2)
    const alpha = listed.places.find(p => p.label === 'Site Alpha')!
    const patched = await http.patch(`/v1/overlays/${alpha.id}`, {
      body: { label: 'Site Alpha Renamed' },
      headers: a.secretHeaders,
    })
    expect(patched.status).toBe(200)
    const found = await (await http.get('/v1/suggest', { query: { q: 'Site Alpha Ren' }, headers: a.secretHeaders })).json() as { results: Array<{ properties: Record<string, unknown> }> }
    expect(found.results[0]!.properties.name).toBe('Site Alpha Renamed')
  })
})
