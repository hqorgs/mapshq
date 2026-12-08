import { beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { resetRateLimiters } from '@stacksjs/router'
import { http } from '@stacksjs/testing'
import { freshBillingState } from '../../fixtures/billing'
import { testProject } from '../../fixtures/keys'

/**
 * Browser use (#64): a publishable key works from the origins it lists and
 * nowhere else, reaches only the browser endpoints, and a secret key sent by
 * a browser is refused before it can be leaned on.
 */

const keys: Record<string, string> = {}

const suggest = (headers: Record<string, string>) => http.get('/v1/suggest', { query: { q: 'pennsy' }, headers })

async function problem(res: Response, status: number, code: string): Promise<void> {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toContain('application/problem+json')
  expect(await res.json()).toMatchObject({ code, status })
}

describe('browser use of /v1 (#64)', () => {
  beforeAll(async () => {
    await freshBillingState('browser-keys')
    const { projectId } = await testProject('Browser Keys', { plan: 'mapshq_business_monthly' })
    const owner = { type: 'Project', id: projectId }
    keys.shop = (await createApiKey({ owner, name: 'Shop', kind: 'publishable', scopes: ['geocode'], allowedOrigins: ['https://shop.example', 'https://*.brand.example'] })).plaintext
    keys.local = (await createApiKey({ owner, name: 'Local dev', kind: 'publishable', scopes: ['geocode'], allowedOrigins: ['http://localhost:5173'] })).plaintext
    keys.secret = (await createApiKey({ owner, name: 'Server', kind: 'secret', scopes: ['geocode', 'usage:read', 'batch'] })).plaintext
  }, 60_000)

  beforeEach(() => {
    resetThrottle()
    resetRateLimiters()
  })

  describe('a publishable key', () => {
    it('works from an origin it lists', async () => {
      expect((await suggest({ 'X-MapsHQ-Key': keys.shop!, 'Origin': 'https://shop.example' })).status).toBe(200)
    })

    it('works from any subdomain of a wildcard entry, but not from the bare domain or another scheme', async () => {
      expect((await suggest({ 'X-MapsHQ-Key': keys.shop!, 'Origin': 'https://checkout.brand.example' })).status).toBe(200)
      await problem(await suggest({ 'X-MapsHQ-Key': keys.shop!, 'Origin': 'https://brand.example' }), 403, 'origin_not_allowed')
      await problem(await suggest({ 'X-MapsHQ-Key': keys.shop!, 'Origin': 'http://checkout.brand.example' }), 403, 'origin_not_allowed')
    })

    it('is refused from an origin it does not list', async () => {
      await problem(await suggest({ 'X-MapsHQ-Key': keys.shop!, 'Origin': 'https://evil.example' }), 403, 'origin_not_allowed')
    })

    it('falls back to the Referer when there is no Origin', async () => {
      expect((await suggest({ 'X-MapsHQ-Key': keys.shop!, 'Referer': 'https://shop.example/checkout?step=2' })).status).toBe(200)
      await problem(await suggest({ 'X-MapsHQ-Key': keys.shop!, 'Referer': 'https://evil.example/page' }), 403, 'origin_not_allowed')
    })

    it('is refused with neither an Origin nor a Referer', async () => {
      await problem(await suggest({ 'X-MapsHQ-Key': keys.shop! }), 403, 'origin_not_allowed')
    })

    it('works from localhost only when the key lists it', async () => {
      await problem(await suggest({ 'X-MapsHQ-Key': keys.shop!, 'Origin': 'http://localhost:5173' }), 403, 'origin_not_allowed')
      expect((await suggest({ 'X-MapsHQ-Key': keys.local!, 'Origin': 'http://localhost:5173' })).status).toBe(200)
      await problem(await suggest({ 'X-MapsHQ-Key': keys.local!, 'Origin': 'http://localhost:3000' }), 403, 'origin_not_allowed')
    })

    it('cannot reach usage or batch', async () => {
      const headers = { 'X-MapsHQ-Key': keys.shop!, 'Origin': 'https://shop.example' }
      await problem(await http.get('/v1/usage', { headers }), 403, 'scope_not_allowed')
      await problem(await http.post('/v1/batch', { headers, body: { rows: ['1600 Pennsylvania Ave NW'] } }), 403, 'scope_not_allowed')
    })
  })

  describe('a secret key', () => {
    it('works from a server', async () => {
      expect((await suggest({ 'X-MapsHQ-Key': keys.secret! })).status).toBe(200)
    })

    it('is refused when a browser sends it, with how to fix it', async () => {
      for (const browser of [{ Origin: 'https://shop.example' }, { Origin: 'null' }, { 'Sec-Fetch-Mode': 'cors' }]) {
        const res = await suggest({ 'X-MapsHQ-Key': keys.secret!, ...browser })
        expect(res.status).toBe(403)
        const body = await res.json() as { code: string, detail: string, request_id: string }
        expect(body.code).toBe('secret_key_in_browser')
        expect(body.detail).toContain('publishable key')
        expect(body.request_id).toBeString()
      }
    })

    it('is refused from a browser on every /v1 group, not only search', async () => {
      await problem(await http.get('/v1/usage', { headers: { 'X-MapsHQ-Key': keys.secret!, 'Origin': 'https://shop.example' } }), 403, 'secret_key_in_browser')
    })
  })

  describe('CORS', () => {
    it('answers a preflight without a key, allowing the key header and caching for a day', async () => {
      const res = await http.options('/v1/suggest', { headers: { 'Origin': 'https://shop.example', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-mapshq-key' } })
      expect(res.status).toBeLessThan(300)
      expect((res.headers.get('access-control-allow-headers') ?? '').toLowerCase()).toContain('x-mapshq-key')
      expect(res.headers.get('access-control-allow-methods')).toContain('GET')
      expect(res.headers.get('access-control-max-age')).toBe('86400')
    })

    it('lets a page read the request id, the rate-limit headers and the usage header', async () => {
      const res = await suggest({ 'X-MapsHQ-Key': keys.shop!, 'Origin': 'https://shop.example' })
      const exposed = (res.headers.get('access-control-expose-headers') ?? '').toLowerCase()
      for (const header of ['x-request-id', 'ratelimit-limit', 'ratelimit-remaining', 'ratelimit-reset', 'retry-after', 'x-hq-usage'])
        expect({ header, exposed: exposed.includes(header) }).toEqual({ header, exposed: true })
    })
  })
})
