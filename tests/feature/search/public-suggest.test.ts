import type { GeocodingResult } from '../../../app/Search/types'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey, revokeApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { resetRateLimiters } from '@stacksjs/router'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { toSearchDocument } from '../../../app/Data/StreetDocument'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { forgetResults } from '../../../app/Search/ResultCache'
import { setAddressStore } from '../../../app/Search/runtime'
import { featureProject } from '../../fixtures/keys'
import { POIS } from '../../fixtures/pois'
import { sampleDocuments, sampleStore } from '../../fixtures/sample'

interface SuggestBody {
  results: GeocodingResult[]
  attribution: string
  debug?: unknown
}

interface ProblemJson {
  type: string
  title: string
  status: number
  code: string
  detail: string
  request_id?: string
  signup_url?: string
  upgrade_url?: string
  reset_at?: string
  param?: string
}

const RELEASE = 'public-suggest-sample'
const publicConfig = config.mapshq.suggest.public as { enabled: boolean, perHour: number, signupUrl: string }
const poiConfig = config.mapshq.poi as { enabled: boolean, inDefaultTypes: boolean }
const original = {
  enabled: publicConfig.enabled,
  perHour: publicConfig.perHour,
  signupUrl: publicConfig.signupUrl,
  poiEnabled: poiConfig.enabled,
  poiInDefault: poiConfig.inDefaultTypes,
}

let secretKey = ''
let tilesKey = ''
let webKey = ''
let revokedKey = ''

const fromIp = (ip: string, extra: Record<string, string> = {}) => ({ 'CF-Connecting-IP': ip, ...extra })

describe('public keyless GET /v1/suggest', () => {
  beforeAll(async () => {
    await refreshDatabase()
    const index = streetIndex()
    if (!(index instanceof MemoryStreetIndex))
      throw new Error('feature tests run on the memory engine (MAPS_ENGINE=memory)')
    await index.createRelease(RELEASE)
    await index.import(RELEASE, [...sampleDocuments(), ...POIS.map(toSearchDocument)])
    await index.activate(RELEASE)
    setAddressStore(sampleStore(), { id: RELEASE, sources: new Set() })
    forgetResults()

    const owner = { type: 'Project', id: (await featureProject()).projectId }
    secretKey = (await createApiKey({ owner, name: 'Public test secret', kind: 'secret', scopes: ['geocode'] })).plaintext
    tilesKey = (await createApiKey({ owner, name: 'Public test tiles', kind: 'secret', scopes: ['tiles'] })).plaintext
    webKey = (await createApiKey({ owner, name: 'Public test web', kind: 'publishable', scopes: ['geocode'], allowedOrigins: ['https://shop.example'] })).plaintext
    const revoked = await createApiKey({ owner, name: 'Public test revoked', kind: 'secret', scopes: ['geocode'] })
    await revokeApiKey(revoked.key.id)
    revokedKey = revoked.plaintext
  }, 60_000)

  beforeEach(() => {
    publicConfig.enabled = true
    publicConfig.perHour = original.perHour
    publicConfig.signupUrl = original.signupUrl
    poiConfig.enabled = original.poiEnabled
    poiConfig.inDefaultTypes = original.poiInDefault
    resetThrottle()
    resetRateLimiters()
  })

  afterAll(() => {
    publicConfig.enabled = original.enabled
    publicConfig.perHour = original.perHour
    publicConfig.signupUrl = original.signupUrl
    poiConfig.enabled = original.poiEnabled
    poiConfig.inDefaultTypes = original.poiInDefault
    resetThrottle()
    resetRateLimiters()
  })

  it('serves address typeahead suggestions without an API key and reports public rate-limit headers', async () => {
    const res = await http.get('/v1/suggest', {
      query: { q: '1600 pennsy' },
      headers: fromIp('203.0.113.10', { Origin: 'https://demo.example' }),
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-mapshq-access')).toBe('public')
    expect(res.headers.get('x-mapshq-billable')).toBe('none')
    // Must not be marked for shared CDN caching so hourly per-IP limits stay enforced.
    expect(res.headers.get('cdn-cache-control')).toBeNull()
    expect(res.headers.get('ratelimit-limit')).toBe(String(original.perHour))
    expect(res.headers.get('ratelimit-remaining')).toBe(String(original.perHour - 1))
    expect(Number(res.headers.get('ratelimit-reset'))).toBeGreaterThan(0)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect((res.headers.get('access-control-expose-headers') ?? '').toLowerCase()).toContain('x-mapshq-access')

    const body = await res.json<SuggestBody>()
    expect(body.results[0]!.text).toContain('Pennsylvania')
    expect(body.results[0]!.properties!.house_number).toBe('1600')
    expect(typeof body.attribution).toBe('string')
  })

  it('enforces the hourly per-IP limit and prompts the caller to sign up on 429', async () => {
    publicConfig.perHour = 3
    resetThrottle()
    resetRateLimiters()

    const ip = '203.0.113.42'
    const first = await http.get('/v1/suggest', { query: { q: '1600 pennsy' }, headers: fromIp(ip) })
    const second = await http.get('/v1/suggest', { query: { q: '10 downing st' }, headers: fromIp(ip) })
    const third = await http.get('/v1/suggest', { query: { q: 'hauptstr 12 ber' }, headers: fromIp(ip) })
    expect([first.status, second.status, third.status]).toEqual([200, 200, 200])
    expect(first.headers.get('ratelimit-remaining')).toBe('2')
    expect(second.headers.get('ratelimit-remaining')).toBe('1')
    expect(third.headers.get('ratelimit-remaining')).toBe('0')

    const limited = await http.get('/v1/suggest', {
      query: { q: '1600 pennsy' },
      headers: fromIp(ip, { 'Origin': 'https://demo.example', 'X-Request-Id': 'req_public-limit-1' }),
    })
    expect(limited.status).toBe(429)
    expect(limited.headers.get('content-type')).toContain('application/problem+json')
    expect(limited.headers.get('access-control-allow-origin')).toBe('*')
    expect(limited.headers.get('ratelimit-limit')).toBe('3')
    expect(limited.headers.get('ratelimit-remaining')).toBe('0')
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(Number(limited.headers.get('retry-after'))).toBeLessThanOrEqual(3600)

    const body = await limited.json<ProblemJson>()
    expect(body).toMatchObject({
      type: 'https://mapshq.org/errors/rate_limited',
      title: 'Too many requests',
      status: 429,
      code: 'rate_limited',
      request_id: 'req_public-limit-1',
      signup_url: config.mapshq.suggest.public.signupUrl,
      upgrade_url: config.mapshq.quota.upgradeUrl,
    })
    expect(body.detail.toLowerCase()).toContain('sign up')
    expect(body.detail).toContain(config.mapshq.suggest.public.signupUrl)
    expect(body.reset_at).toBeString()
    expect(new Date(body.reset_at!).getTime()).toBeGreaterThan(Date.now())

    // Another IP gets its own hourly budget.
    const otherIp = await http.get('/v1/suggest', { query: { q: '1600 pennsy' }, headers: fromIp('198.51.100.9') })
    expect(otherIp.status).toBe(200)
    expect(otherIp.headers.get('ratelimit-remaining')).toBe('2')

    // A caller with an API key from the already rate-limited IP is not blocked by the public budget.
    const keyed = await http.get('/v1/suggest', {
      query: { q: '1600 pennsy' },
      headers: fromIp(ip, { 'X-MapsHQ-Key': secretKey }),
    })
    expect(keyed.status).toBe(200)
    expect(keyed.headers.get('x-mapshq-access')).toBeNull()
  })

  it('still strictly refuses invalid, revoked, wrong-scope, wrong-origin, or misused keys', async () => {
    const cases: Array<[string, Record<string, string>, Record<string, string>, number, string]> = [
      ['invalid header key', fromIp('203.0.113.50', { 'X-MapsHQ-Key': 'mapshq_sk_nope' }), {}, 401, 'invalid_key'],
      ['invalid query key', fromIp('203.0.113.50'), { key: 'not_a_real_key' }, 401, 'invalid_key'],
      ['revoked key', fromIp('203.0.113.50', { 'X-MapsHQ-Key': revokedKey }), {}, 401, 'invalid_key'],
      ['wrong scope', fromIp('203.0.113.50', { 'X-MapsHQ-Key': tilesKey }), {}, 403, 'scope_not_allowed'],
      ['secret key in URL', fromIp('203.0.113.50'), { key: secretKey }, 403, 'secret_key_in_url'],
      ['secret key from browser', fromIp('203.0.113.50', { 'X-MapsHQ-Key': secretKey, 'Origin': 'https://shop.example' }), {}, 403, 'secret_key_in_browser'],
      ['publishable key from disallowed origin', fromIp('203.0.113.50', { 'X-MapsHQ-Key': webKey, 'Origin': 'https://evil.example' }), {}, 403, 'origin_not_allowed'],
      ['unkeyed edge replay', fromIp('203.0.113.50', { 'X-MapsHQ-Edge': 'replay' }), {}, 401, 'missing_key'],
    ]
    for (const [label, headers, extraQuery, status, code] of cases) {
      const res = await http.get('/v1/suggest', { query: { q: '1600 pennsy', ...extraQuery }, headers })
      expect({ label, status: res.status }).toEqual({ label, status })
      expect(await res.json<ProblemJson>()).toMatchObject({ code, status })
    }
  })

  it('gates paid-only features (POIs, debug) for keyless callers with a signup prompt', async () => {
    poiConfig.enabled = true
    poiConfig.inDefaultTypes = true

    // Default keyless search must not leak POIs.
    const plain = await http.get('/v1/suggest', { query: { q: 'louvre', debug: '1' }, headers: fromIp('203.0.113.60') })
    expect(plain.status).toBe(200)
    const plainBody = await plain.json<SuggestBody>()
    expect(plainBody.debug).toBeUndefined()
    expect(plainBody.results.some(r => r.placeType === 'poi')).toBe(false)

    // Explicitly asking for POIs or categories is refused with 403 plan_not_entitled + signup/upgrade links.
    for (const query of [{ q: 'louvre', types: 'poi' }, { q: 'cafe', categories: 'coffee' }]) {
      const res = await http.get('/v1/suggest', { query, headers: fromIp('203.0.113.61') })
      expect(res.status).toBe(403)
      expect(await res.json<ProblemJson>()).toMatchObject({
        code: 'plan_not_entitled',
        signup_url: config.mapshq.suggest.public.signupUrl,
        upgrade_url: config.mapshq.quota.upgradeUrl,
      })
    }
  })

  it('handles empty queries and parameter validation cleanly without a key', async () => {
    const empty = await http.get('/v1/suggest', { query: { q: '' }, headers: fromIp('203.0.113.70') })
    expect(empty.status).toBe(200)
    expect((await empty.json<SuggestBody>()).results).toEqual([])

    const bad = await http.get('/v1/suggest', { query: { q: 'pennsy', limit: '0' }, headers: fromIp('203.0.113.70') })
    expect(bad.status).toBe(400)
    expect(await bad.json<ProblemJson>()).toMatchObject({ code: 'invalid_parameter', param: 'limit' })
  })

  it('requires an API key when public suggest is disabled in config', async () => {
    publicConfig.enabled = false
    const res = await http.get('/v1/suggest', { query: { q: '1600 pennsy' }, headers: fromIp('203.0.113.80') })
    expect(res.status).toBe(401)
    expect(await res.json<ProblemJson>()).toMatchObject({ code: 'missing_key', status: 401 })
  })
})
