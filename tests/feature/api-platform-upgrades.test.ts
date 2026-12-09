import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey, revokeApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { resetRateLimiters } from '@stacksjs/router'
import { http } from '@stacksjs/testing'
import { flushUsage } from '../../app/Billing/meter'
import { toSearchDocument } from '../../app/Data/StreetDocument'
import { streetIndex } from '../../app/Search/engine'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { forgetResults } from '../../app/Search/ResultCache'
import { setAddressStore } from '../../app/Search/runtime'
import { setRoutingEngine, type RoutingEngine } from '../../app/Support/Routing/engine'
import { createClient, MapsHQError } from '../../packages/sdk/src/index'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'
import { POIS } from '../fixtures/pois'
import { sampleDocuments, sampleStore } from '../fixtures/sample'

const RELEASE = 'api-upgrades-sample'

let paidAllKey = ''
let paidGeocodeOnlyKey = ''
let freeGeocodeKey = ''
let freeGeocodeKeyId = 0
let freePubKey = ''
let restoreRouting: RoutingEngine | null = null

const poiCfg = config.mapshq.poi as { enabled: boolean, inDefaultTypes: boolean }
const publicCfg = config.mapshq.suggest.public as { enabled: boolean, perHour: number, signupUrl: string }
const saved = {
  poiEnabled: poiCfg.enabled,
  poiInDefault: poiCfg.inDefaultTypes,
  publicEnabled: publicCfg.enabled,
  publicPerHour: publicCfg.perHour,
}

function localFetch(): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const url = new URL(urlStr)
    const method = (init?.method ?? 'GET').toUpperCase()
    const headers: Record<string, string> = {}
    if (init?.headers)
      new Headers(init.headers).forEach((v, k) => { headers[k] = v })
    const pathAndQuery = `${url.pathname}${url.search}`
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    const res = method === 'POST'
      ? await http.post(pathAndQuery, { body, headers })
      : method === 'DELETE'
        ? await http.delete(pathAndQuery, { headers })
        : await http.get(pathAndQuery, { headers })
    const resHeaders = new Headers()
    res.headers.forEach((v, k) => resHeaders.set(k, v))
    return new Response(await res.text(), { status: res.status, headers: resHeaders })
  }) as typeof fetch
}

const mockRoutingEngine: RoutingEngine = {
  async directions({ waypoints }) {
    return [{
      distance: 1500,
      duration: 210,
      geometry: waypoints,
      steps: [{ instruction: 'Head east', distance: 1500, duration: 210 }],
      summary: 'Pennsylvania Ave',
    }]
  },
  async matrix({ origins, destinations }) {
    return {
      durations: origins.map(() => destinations.map(() => 180)),
      distances: origins.map(() => destinations.map(() => 1200)),
    }
  },
  async isochrone({ center, contours }) {
    return contours.map(c => ({
      contour: c,
      coordinates: [[
        [center.lng, center.lat],
        [center.lng + 0.01, center.lat],
        [center.lng, center.lat + 0.01],
        [center.lng, center.lat],
      ]],
    }))
  },
  async match({ coordinates }) {
    return { geometry: coordinates, confidence: 0.98, distance: 500, duration: 60 }
  },
  async elevation({ points }) {
    return points.map(p => ({ lat: p.lat, lng: p.lng, elevation: 15 }))
  },
}

async function keyUsageTotal(keyId: number, meter?: string): Promise<number> {
  await flushUsage()
  let q = db.selectFrom('usage_daily').select(['count']).where('api_key_id', '=', keyId)
  if (meter) q = q.where('meter', '=', meter)
  const rows = await q.execute() as Array<{ count: number }>
  return rows.reduce((sum, r) => sum + Number(r.count), 0)
}

beforeAll(async () => {
  await freshBillingState(`${RELEASE}-base`)
  const index = streetIndex()
  if (!(index instanceof MemoryStreetIndex))
    throw new Error('feature tests run on the memory engine')
  await index.createRelease(RELEASE)
  await index.import(RELEASE, [...sampleDocuments(), ...POIS.map(toSearchDocument)])
  await index.activate(RELEASE)
  setAddressStore(sampleStore(), { id: RELEASE, sources: new Set() })
  forgetResults()

  restoreRouting = setRoutingEngine(mockRoutingEngine)

  const paidProj = await testProject('Upgrades Paid Team', { plan: 'mapshq_business_monthly' })
  paidAllKey = (await createApiKey({
    owner: { type: 'Project', id: paidProj.projectId },
    name: 'paid-all',
    kind: 'secret',
    scopes: ['geocode', 'verify', 'batch', 'routing', 'tiles', 'datasets', 'usage:read'],
  })).plaintext
  paidGeocodeOnlyKey = (await createApiKey({
    owner: { type: 'Project', id: paidProj.projectId },
    name: 'paid-geo',
    kind: 'secret',
    scopes: ['geocode'],
  })).plaintext

  const freeProj = await testProject('Upgrades Free Team')
  const freeCreated = await createApiKey({
    owner: { type: 'Project', id: freeProj.projectId },
    name: 'free-geo',
    kind: 'secret',
    scopes: ['geocode'],
  })
  freeGeocodeKey = freeCreated.plaintext
  freeGeocodeKeyId = freeCreated.key.id
  freePubKey = (await createApiKey({
    owner: { type: 'Project', id: freeProj.projectId },
    name: 'free-pub',
    kind: 'publishable',
    scopes: ['geocode'],
    allowedOrigins: ['https://app.example'],
  })).plaintext
}, 60_000)

beforeEach(() => {
  poiCfg.enabled = saved.poiEnabled
  poiCfg.inDefaultTypes = saved.poiInDefault
  publicCfg.enabled = true
  publicCfg.perHour = saved.publicPerHour
  resetThrottle()
  resetRateLimiters()
})

afterAll(async () => {
  if (restoreRouting) setRoutingEngine(restoreRouting)
  poiCfg.enabled = saved.poiEnabled
  poiCfg.inDefaultTypes = saved.poiInDefault
  publicCfg.enabled = saved.publicEnabled
  publicCfg.perHour = saved.publicPerHour
  resetThrottle()
  resetRateLimiters()
  await flushUsage()
})

describe('API Platform Upgrades', () => {
  describe('1. MCP security, entitlements, and accurate metering', () => {
    it('does not bill initialize or tools/list, and enforces per-tool scopes and plan features', async () => {
      const before = await keyUsageTotal(freeGeocodeKeyId)

      const initRes = await http.post('/v1/mcp', {
        body: { jsonrpc: '2.0', id: 1, method: 'initialize' },
        headers: { 'X-MapsHQ-Key': freeGeocodeKey },
      })
      expect(initRes.status).toBe(200)

      const listRes = await http.post('/v1/mcp', {
        body: { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        headers: { 'X-MapsHQ-Key': freeGeocodeKey },
      })
      expect(listRes.status).toBe(200)
      expect(await keyUsageTotal(freeGeocodeKeyId)).toBe(before)

      // Free geocode-only key cannot bypass verify or routing scopes or Pro-only ipGeolocation.
      const verifyDenied = await http.post('/v1/mcp', {
        body: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'verify_address', arguments: { country: 'US', city: 'Washington' } } },
        headers: { 'X-MapsHQ-Key': freeGeocodeKey },
      })
      expect(verifyDenied.status).toBe(403)
      expect((await verifyDenied.json() as { code: string }).code).toBe('scope_not_allowed')

      const routingDenied = await http.post('/v1/mcp', {
        body: { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'directions', arguments: { waypoints: [{ lat: 38.89, lng: -77.03 }, { lat: 38.90, lng: -77.01 }] } } },
        headers: { 'X-MapsHQ-Key': freeGeocodeKey },
      })
      expect(routingDenied.status).toBe(403)
      expect((await routingDenied.json() as { code: string }).code).toBe('scope_not_allowed')

      const ipDenied = await http.post('/v1/mcp', {
        body: { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'ip_geolocate', arguments: { address: '8.8.8.8' } } },
        headers: { 'X-MapsHQ-Key': freeGeocodeKey },
      })
      expect(ipDenied.status).toBe(403)
      expect(await ipDenied.json()).toMatchObject({ code: 'plan_not_entitled', upgrade_url: config.mapshq.quota.upgradeUrl })

      // Failed tool call (empty query -> isError: true) bills nothing.
      const errCall = await http.post('/v1/mcp', {
        body: { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'geocode', arguments: { query: '' } } },
        headers: { 'X-MapsHQ-Key': freeGeocodeKey },
      })
      expect(errCall.status).toBe(200)
      expect((await errCall.json() as { result: { isError: boolean } }).result.isError).toBe(true)
      expect(await keyUsageTotal(freeGeocodeKeyId)).toBe(before)

      // Successful geocode bills 1 geocode_requests.
      const okCall = await http.post('/v1/mcp', {
        body: { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'geocode', arguments: { query: '1600 pennsylvania ave nw washington', countries: ['US'] } } },
        headers: { 'X-MapsHQ-Key': freeGeocodeKey },
      })
      expect(okCall.status).toBe(200)
      expect(await keyUsageTotal(freeGeocodeKeyId, 'geocode_requests')).toBe(before + 1)
    })
  })

  describe('2. Compat bug fixes (retrieve/details) & Google Geocode / Mapbox Directions', () => {
    it('returns full details on Google Place Details and Mapbox Retrieve, and serves Google Geocode + Mapbox Directions', async () => {
      const sugRes = await http.get('/v1/suggest', { query: { q: '1600 pennsy' }, headers: { 'X-MapsHQ-Key': paidAllKey } })
      const topId = (await sugRes.json() as { results: Array<{ id: string }> }).results[0]!.id

      // Google Place Details (previously broken by reading body.result instead of body.results[0])
      const gDet = await http.get(`/compat/google/maps/api/place/details/json?place_id=${encodeURIComponent(topId)}&key=${paidAllKey}`)
      expect(gDet.status).toBe(200)
      const gDetJson = await gDet.json() as { status: string, result: { place_id: string, geometry: { location: { lat: number, lng: number }, location_type: string }, address_components: Array<{ types: string[] }> } }
      expect(gDetJson.status).toBe('OK')
      expect(gDetJson.result.place_id).toBe(topId)
      expect(gDetJson.result.geometry.location.lat).toBeCloseTo(38.8977, 2)
      expect(gDetJson.result.address_components.length).toBeGreaterThan(0)

      // Mapbox Retrieve (previously broken by reading body.result instead of body.results)
      const mbRet = await http.get(`/compat/mapbox/search/searchbox/v1/retrieve/${encodeURIComponent(topId)}?access_token=${paidAllKey}`)
      expect(mbRet.status).toBe(200)
      const mbRetJson = await mbRet.json() as { type: string, features: Array<{ geometry: { coordinates: [number, number] }, properties: { mapbox_id: string, context: Record<string, unknown> } }> }
      expect(mbRetJson.type).toBe('FeatureCollection')
      expect(mbRetJson.features).toHaveLength(1)
      expect(mbRetJson.features[0]!.properties.mapbox_id).toBe(topId)
      expect(mbRetJson.features[0]!.geometry.coordinates[1]).toBeCloseTo(38.8977, 2)
      expect(Object.keys(mbRetJson.features[0]!.properties.context).length).toBeGreaterThan(0)

      // Google Geocoding API (forward & reverse)
      const gFwd = await http.get(`/compat/google/maps/api/geocode/json?address=${encodeURIComponent('1600 Pennsylvania Ave NW, Washington')}&components=country:us&key=${paidAllKey}`)
      expect(gFwd.status).toBe(200)
      const gFwdJson = await gFwd.json() as { status: string, results: Array<{ formatted_address: string, geometry: { location: { lat: number, lng: number } } }> }
      expect(gFwdJson.status).toBe('OK')
      expect(gFwdJson.results[0]!.formatted_address).toContain('Pennsylvania')

      const gRev = await http.get(`/compat/google/maps/api/geocode/json?latlng=38.8977,-77.0365&key=${paidAllKey}`)
      expect(gRev.status).toBe(200)
      expect((await gRev.json() as { status: string }).status).toBe('OK')

      // Mapbox Directions API v5
      const mbDir = await http.get(`/compat/mapbox/directions/v5/mapbox/driving/-77.0365,38.8977;-77.01,38.89?access_token=${paidAllKey}`)
      expect(mbDir.status).toBe(200)
      const mbDirJson = await mbDir.json() as { code: string, routes: Array<{ distance: number, duration: number }>, waypoints: unknown[] }
      expect(mbDirJson.code).toBe('Ok')
      expect(mbDirJson.routes[0]!.distance).toBe(1500)
      expect(mbDirJson.waypoints).toHaveLength(2)

      // Compat Directions requires routing scope
      const noScope = await http.get(`/compat/mapbox/directions/v5/mapbox/driving/-77.0365,38.8977;-77.01,38.89?access_token=${paidGeocodeOnlyKey}`)
      expect(noScope.status).toBe(403)

      // Compat POI entitlement check on Free plan
      poiCfg.enabled = true
      const freePoi = await http.get(`/compat/google/maps/api/place/autocomplete/json?input=louvre&types=establishment&key=${freeGeocodeKey}`)
      expect(freePoi.status).toBe(403)
      expect((await freePoi.json() as { code: string }).code).toBe('plan_not_entitled')
    })
  })

  describe('3. Keyless GET /v1/retrieve/{id} sharing the hourly per-IP budget', () => {
    it('supports keyless suggest -> retrieve on the same IP bucket and blocks permanent=true', async () => {
      publicCfg.perHour = 2
      resetThrottle()
      resetRateLimiters()

      const ipHeaders = { 'CF-Connecting-IP': '198.51.100.77' }
      const sug = await http.get('/v1/suggest', { query: { q: '1600 pennsy' }, headers: ipHeaders })
      expect(sug.status).toBe(200)
      expect(sug.headers.get('ratelimit-remaining')).toBe('1')
      const id = (await sug.json() as { results: Array<{ id: string }> }).results[0]!.id

      const ret = await http.get(`/v1/retrieve/${encodeURIComponent(id)}`, { headers: ipHeaders })
      expect(ret.status).toBe(200)
      expect(ret.headers.get('x-mapshq-access')).toBe('public')
      expect(ret.headers.get('x-mapshq-billable')).toBe('none')
      expect(ret.headers.get('ratelimit-remaining')).toBe('0')
      expect((await ret.json() as { results: Array<{ id: string }> }).results[0]!.id).toBe(id)

      // 3rd request from same IP hits hourly 429 with signup prompt.
      const limited = await http.get(`/v1/retrieve/${encodeURIComponent(id)}`, { headers: ipHeaders })
      expect(limited.status).toBe(429)
      expect(await limited.json()).toMatchObject({ code: 'rate_limited', signup_url: publicCfg.signupUrl })

      // Permanent geocoding is refused for keyless callers (fresh IP).
      const perm = await http.get(`/v1/retrieve/${encodeURIComponent(id)}`, { query: { permanent: 'true' }, headers: { 'CF-Connecting-IP': '198.51.100.78' } })
      expect(perm.status).toBe(403)
      expect(await perm.json()).toMatchObject({ code: 'plan_not_entitled', signup_url: publicCfg.signupUrl })
    })
  })

  describe('4. Idempotency-Key middleware on mutating POST routes', () => {
    it('replays identical POST /v1/batch & /v1/overlays responses without duplicate creation and rejects mismatched payloads with 409', async () => {
      const idempKey = `batch-${crypto.randomUUID()}`
      const payload = { rows: ['1600 Pennsylvania Ave NW, Washington'], countries: ['US'] }

      const first = await http.post('/v1/batch', {
        body: payload,
        headers: { 'X-MapsHQ-Key': paidAllKey, 'Idempotency-Key': idempKey },
      })
      expect(first.status).toBe(202)
      expect(first.headers.get('idempotency-replayed')).toBeNull()
      const firstBody = await first.json() as { id: string }

      const second = await http.post('/v1/batch', {
        body: payload,
        headers: { 'X-MapsHQ-Key': paidAllKey, 'Idempotency-Key': idempKey },
      })
      expect(second.status).toBe(202)
      expect(second.headers.get('idempotency-replayed')).toBe('true')
      expect((await second.json() as { id: string }).id).toBe(firstBody.id)

      // Reusing same key with different payload -> 409 conflict
      const conflict = await http.post('/v1/batch', {
        body: { rows: ['10 Downing Street, London'], countries: ['GB'] },
        headers: { 'X-MapsHQ-Key': paidAllKey, 'Idempotency-Key': idempKey },
      })
      expect(conflict.status).toBe(409)
      expect((await conflict.json() as { code: string }).code).toBe('conflict')

      // Invalid Idempotency-Key -> 400 invalid_parameter
      const bad = await http.post('/v1/batch', {
        body: payload,
        headers: { 'X-MapsHQ-Key': paidAllKey, 'Idempotency-Key': 'has space invalid' },
      })
      expect(bad.status).toBe(400)
      expect((await bad.json() as { code: string, param: string }).param).toBe('Idempotency-Key')

      // Works on POST /v1/overlays too (second identical call replays 201 instead of duplicate-name 409)
      const ovKey = `ov-${crypto.randomUUID()}`
      const ovBody = { label: `Depot ${ovKey.slice(-6)}`, lat: 38.89, lng: -77.03, country: 'US' }
      const ov1 = await http.post('/v1/overlays', { body: ovBody, headers: { 'X-MapsHQ-Key': paidAllKey, 'Idempotency-Key': ovKey } })
      expect(ov1.status).toBe(201)
      const ov2 = await http.post('/v1/overlays', { body: ovBody, headers: { 'X-MapsHQ-Key': paidAllKey, 'Idempotency-Key': ovKey } })
      expect(ov2.status).toBe(201)
      expect(ov2.headers.get('idempotency-replayed')).toBe('true')
    })
  })

  describe('5. Synchronous bulk endpoints (POST /v1/geocode/bulk & POST /v1/verify/bulk)', () => {
    it('processes mixed forward/reverse items with partial failure isolation and verifies bulk addresses with deliverability', async () => {
      const geoRes = await http.post('/v1/geocode/bulk', {
        body: {
          items: [
            { q: '1600 Pennsylvania Ave NW, Washington', countries: ['US'] },
            { lat: 38.8977, lng: -77.0365 },
            { q: '' }, // invalid item should not fail the whole bulk request
          ],
        },
        headers: { 'X-MapsHQ-Key': paidAllKey, 'Idempotency-Key': `bulk-geo-${crypto.randomUUID()}` },
      })
      expect(geoRes.status).toBe(200)
      const geo = await geoRes.json() as {
        results: Array<{ index: number, mode: string, ok: boolean, results?: unknown[], error?: { code: string } }>
        summary: { total: number, succeeded: number, failed: number }
      }
      expect(geo.summary).toEqual({ total: 3, succeeded: 2, failed: 1 })
      expect(geo.results[0]).toMatchObject({ index: 0, mode: 'search', ok: true })
      expect(geo.results[1]).toMatchObject({ index: 1, mode: 'reverse', ok: true })
      expect(geo.results[2]).toMatchObject({ index: 2, ok: false, error: { code: 'invalid_parameter' } })

      // Rejects > 50 items
      const tooMany = await http.post('/v1/geocode/bulk', {
        body: { items: Array.from({ length: 51 }, () => 'Berlin') },
        headers: { 'X-MapsHQ-Key': paidAllKey },
      })
      expect(tooMany.status).toBe(400)

      // Bulk verify (requires verify scope)
      const verRes = await http.post('/v1/verify/bulk', {
        body: {
          items: [
            { line: '1600 Pennsylvania Ave NW', city: 'Washington', region: 'DC', postalCode: '20500', country: 'US' },
            { line: '99999 Nonexistent Street', city: 'Nowhere', postalCode: '00000', country: 'US' },
            { line: '', city: 'Washington', postalCode: '20500', country: 'US' },
          ],
        },
        headers: { 'X-MapsHQ-Key': paidAllKey },
      })
      expect(verRes.status).toBe(200)
      const ver = await verRes.json() as {
        results: Array<{ index: number, ok: boolean, result?: unknown, deliverability?: { verdict: string } }>
        summary: { total: number, succeeded: number, failed: number, matched: number }
      }
      expect(ver.summary).toEqual({ total: 3, succeeded: 2, failed: 1, matched: 1 })
      expect(ver.results[0]!.deliverability?.verdict).toBe('deliverable')
      expect(ver.results[1]!.deliverability?.verdict).toBe('undeliverable')
      expect(ver.results[2]!.ok).toBe(false)

      // Geocode-only key cannot call /v1/verify/bulk
      const verDenied = await http.post('/v1/verify/bulk', {
        body: { items: [{ line: '1600 Pennsylvania Ave NW', city: 'Washington', postalCode: '20500', country: 'US' }] },
        headers: { 'X-MapsHQ-Key': paidGeocodeOnlyKey },
      })
      expect(verDenied.status).toBe(403)
    })
  })

  describe('6. GeoJSON format (?format=geojson) & field masking (?fields=)', () => {
    it('returns RFC 7946 FeatureCollection for format=geojson and trims fields for fields=', async () => {
      const geoRes = await http.get('/v1/suggest', {
        query: { q: '1600 pennsy', format: 'geojson' },
        headers: { 'X-MapsHQ-Key': paidAllKey },
      })
      expect(geoRes.status).toBe(200)
      expect(geoRes.headers.get('content-type')).toContain('application/geo+json')
      // Custom formats must not pollute shared CDN cache entries.
      expect(geoRes.headers.get('cdn-cache-control')).toBeNull()
      const fc = await geoRes.json() as { type: string, features: Array<{ type: string, geometry: { type: string, coordinates: [number, number] }, properties: Record<string, unknown> }> }
      expect(fc.type).toBe('FeatureCollection')
      expect(fc.features[0]!.type).toBe('Feature')
      expect(fc.features[0]!.geometry.type).toBe('Point')
      expect(fc.features[0]!.geometry.coordinates[1]).toBeCloseTo(38.8977, 2)

      // Field masking on /v1/search
      const maskedRes = await http.get('/v1/search', {
        query: { q: '1600 pennsylvania ave nw washington', fields: 'id,text,properties.house_number' },
        headers: { 'X-MapsHQ-Key': paidAllKey },
      })
      expect(maskedRes.status).toBe(200)
      const masked = await maskedRes.json() as { results: Array<Record<string, unknown>> }
      expect(Object.keys(masked.results[0]!).sort()).toEqual(['id', 'properties', 'text'])
      expect(Object.keys(masked.results[0]!.properties as Record<string, unknown>)).toEqual(['house_number'])

      // Invalid format / fields rejected with 400
      expect((await http.get('/v1/suggest', { query: { q: 'pennsy', format: 'xml' }, headers: { 'X-MapsHQ-Key': paidAllKey } })).status).toBe(400)
      expect((await http.get('/v1/suggest', { query: { q: 'pennsy', fields: 'bogus_field' }, headers: { 'X-MapsHQ-Key': paidAllKey } })).status).toBe(400)
    })
  })

  describe('7. Deliverability diff metadata on POST /v1/verify', () => {
    it('reports deliverable + corrected_fields when standardized, and undeliverable when unmatched', async () => {
      const ok = await http.post('/v1/verify', {
        body: { line: '1600 pennsylvania ave nw', city: 'Washington', region: 'DC', postalCode: '20500', country: 'US' },
        headers: { 'X-MapsHQ-Key': paidAllKey },
      })
      expect(ok.status).toBe(200)
      const okJson = await ok.json() as { result: Record<string, unknown>, deliverability: { verdict: string, corrected_fields: string[], missing_components: string[], unconfirmed_components: string[] } }
      expect(okJson.result).toBeTruthy()
      expect(okJson.deliverability.verdict).toBe('deliverable')
      expect(okJson.deliverability.corrected_fields).toContain('line')
      expect(okJson.deliverability.missing_components).toEqual([])
      expect(okJson.deliverability.unconfirmed_components).toEqual([])

      const miss = await http.post('/v1/verify', {
        body: { line: 'Nonexistent Alley', city: 'Nowhere', postalCode: '99999', country: 'US' },
        headers: { 'X-MapsHQ-Key': paidAllKey },
      })
      expect(miss.status).toBe(200)
      const missJson = await miss.json() as { result: null, deliverability: { verdict: string, missing_components: string[] } }
      expect(missJson.result).toBeNull()
      expect(missJson.deliverability.verdict).toBe('undeliverable')
      expect(missJson.deliverability.missing_components).toContain('house_number')
    })
  })

  describe('8. Signed short-lived client tokens (POST /v1/tokens)', () => {
    it('mints scoped short-lived tokens, enforces origin/scope/revocation, and rejects publishable minting', async () => {
      const proj = await testProject('Client Token Team', { plan: 'mapshq_business_monthly' })
      const parent = await createApiKey({
        owner: { type: 'Project', id: proj.projectId },
        name: 'token-parent',
        kind: 'secret',
        scopes: ['geocode', 'verify'],
      })

      // Mint a geocode-only token locked to https://mobile.example
      const mintRes = await http.post('/v1/tokens', {
        body: { scopes: ['geocode'], ttl_seconds: 300, origins: ['https://mobile.example'], subject: 'session-99' },
        headers: { 'X-MapsHQ-Key': parent.plaintext },
      })
      expect(mintRes.status).toBe(201)
      const minted = await mintRes.json() as { token: string, expires_in: number, scopes: string[], origins: string[], subject: string }
      expect(minted.token).toMatch(/^mapshq_tok_/)
      expect(minted.expires_in).toBe(300)
      expect(minted.scopes).toEqual(['geocode'])

      // Works from allowed origin (via header, Bearer, or ?key=)
      const okHeader = await http.get('/v1/suggest', {
        query: { q: '1600 pennsy' },
        headers: { 'X-MapsHQ-Key': minted.token, 'Origin': 'https://mobile.example' },
      })
      expect(okHeader.status).toBe(200)
      expect(okHeader.headers.get('x-mapshq-access')).toBeNull()

      const okBearer = await http.get('/v1/search', {
        query: { q: '1600 pennsy' },
        headers: { Authorization: `Bearer ${minted.token}`, Origin: 'https://mobile.example' },
      })
      expect(okBearer.status).toBe(200)

      // Refused from disallowed origin
      const badOrigin = await http.get('/v1/suggest', {
        query: { q: '1600 pennsy' },
        headers: { 'X-MapsHQ-Key': minted.token, 'Origin': 'https://evil.example' },
      })
      expect(badOrigin.status).toBe(403)
      expect((await badOrigin.json() as { code: string }).code).toBe('origin_not_allowed')

      // Refused on ungranted / server-only scope (verify) or trying to mint another token
      const badScope = await http.post('/v1/verify', {
        body: { line: '1600 Pennsylvania Ave NW', city: 'Washington', postalCode: '20500', country: 'US' },
        headers: { 'X-MapsHQ-Key': minted.token, 'Origin': 'https://mobile.example' },
      })
      expect(badScope.status).toBe(403)

      const mintFromToken = await http.post('/v1/tokens', {
        body: { scopes: ['geocode'] },
        headers: { 'X-MapsHQ-Key': minted.token, 'Origin': 'https://mobile.example' },
      })
      expect(mintFromToken.status).toBe(403)

      // Publishable key cannot mint tokens; requesting server-only scope is rejected
      const pubMint = await http.post('/v1/tokens', {
        body: { scopes: ['geocode'] },
        headers: { 'X-MapsHQ-Key': freePubKey, 'Origin': 'https://app.example' },
      })
      expect(pubMint.status).toBe(403)

      const serverScopeMint = await http.post('/v1/tokens', {
        body: { scopes: ['verify'] },
        headers: { 'X-MapsHQ-Key': parent.plaintext },
      })
      expect(serverScopeMint.status).toBe(400)

      // Tampered token signature is rejected with 401
      const tampered = await http.get('/v1/suggest', {
        query: { q: '1600 pennsy' },
        headers: { 'X-MapsHQ-Key': `${minted.token.slice(0, -4)}AAAA`, 'Origin': 'https://mobile.example' },
      })
      expect(tampered.status).toBe(401)

      // Revoking the parent secret key immediately invalidates the minted token
      await revokeApiKey(parent.key.id)
      const afterRevoke = await http.get('/v1/suggest', {
        query: { q: '1600 pennsy' },
        headers: { 'X-MapsHQ-Key': minted.token, 'Origin': 'https://mobile.example' },
      })
      expect(afterRevoke.status).toBe(401)
      expect((await afterRevoke.json() as { code: string }).code).toBe('invalid_key')
    })
  })

  describe('9. @mapshq/sdk keyless mode, new methods, and MapsHQError.signupUrl', () => {
    it('supports keyless client suggest/retrieve, surfaces signupUrl on 429, and calls bulkGeocode/bulkVerify/createToken', async () => {
      publicCfg.perHour = 1
      resetThrottle()
      resetRateLimiters()

      const keyless = createClient({
        baseUrl: 'https://mapshq.test',
        fetch: localFetch(),
        maxRetries: 0,
      })
      const first = await keyless.suggest({ q: '1600 pennsy' }, { headers: { 'CF-Connecting-IP': '198.51.100.123' } })
      expect(first.results.length).toBeGreaterThan(0)

      let caught: MapsHQError | null = null
      try {
        await keyless.suggest({ q: '1600 pennsy' }, { headers: { 'CF-Connecting-IP': '198.51.100.123' } })
      }
      catch (err) {
        caught = err as MapsHQError
      }
      expect(caught).toBeInstanceOf(MapsHQError)
      expect(caught!.status).toBe(429)
      expect(caught!.signupUrl).toBe(publicCfg.signupUrl)
      expect(caught!.upgradeUrl).toBe(config.mapshq.quota.upgradeUrl)

      // Keyed SDK new methods
      const sdk = createClient({ key: paidAllKey, baseUrl: 'https://mapshq.test', fetch: localFetch() })
      const bulk = await sdk.bulkGeocode({ items: ['1600 Pennsylvania Ave NW, Washington'] }, { idempotencyKey: `sdk-${crypto.randomUUID()}` })
      expect(bulk.summary.succeeded).toBe(1)

      const tok = await sdk.createToken({ scopes: ['geocode'], ttl_seconds: 120 })
      expect(tok.token).toMatch(/^mapshq_tok_/)
    })
  })
})
