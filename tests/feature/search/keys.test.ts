import { beforeAll, describe, expect, it } from 'bun:test'
import { createApiKey, revokeApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { sampleDocuments } from '../../fixtures/sample'

const owner = { type: 'Project', id: 1 }
const keys: Record<string, string> = {}

const suggest = (headers: Record<string, string> = {}, query: Record<string, string> = {}) =>
  http.get('/v1/suggest', { query: { q: 'pennsy', ...query }, headers })

async function problem(res: Awaited<ReturnType<typeof suggest>>, status: number, code: string): Promise<void> {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toContain('application/problem+json')
  expect(await res.json()).toMatchObject({ code, status })
}

describe('API keys on /v1 (#74)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    const index = streetIndex()
    if (!(index instanceof MemoryStreetIndex))
      throw new Error('feature tests run on the memory engine')
    if (!(await index.stats()).activeRelease) {
      await index.createRelease('keys-sample')
      await index.import('keys-sample', sampleDocuments())
      await index.activate('keys-sample')
    }
    keys.secret = (await createApiKey({ owner, name: 'Server', kind: 'secret', scopes: ['geocode'] })).plaintext
    keys.tiles = (await createApiKey({ owner, name: 'Tiles', kind: 'secret', scopes: ['tiles'] })).plaintext
    keys.web = (await createApiKey({ owner, name: 'Web', kind: 'publishable', scopes: ['geocode'], allowedOrigins: ['https://shop.example'] })).plaintext
    const revoked = await createApiKey({ owner, name: 'Old', kind: 'secret', scopes: ['geocode'] })
    await revokeApiKey(revoked.key.id)
    keys.revoked = revoked.plaintext
  }, 60_000)

  it('answers a request with a valid key', async () => {
    expect((await suggest({ 'X-MapsHQ-Key': keys.secret! })).status).toBe(200)
  })

  it('refuses a missing key (401 missing_key) and an unknown or revoked one (401 invalid_key)', async () => {
    await problem(await suggest(), 401, 'missing_key')
    await problem(await suggest({ 'X-MapsHQ-Key': 'mapshq_sk_nope' }), 401, 'invalid_key')
    await problem(await suggest({ 'X-MapsHQ-Key': keys.revoked! }), 401, 'invalid_key')
  })

  it('refuses a key without the route\'s scope (403 scope_not_allowed)', async () => {
    await problem(await suggest({ 'X-MapsHQ-Key': keys.tiles! }), 403, 'scope_not_allowed')
  })

  it('takes a publishable key from the URL, from an allowed origin only', async () => {
    expect((await suggest({ Origin: 'https://shop.example' }, { key: keys.web! })).status).toBe(200)
    await problem(await suggest({ Origin: 'https://evil.example' }, { key: keys.web! }), 403, 'origin_not_allowed')
  })

  it('refuses a secret key in the URL (403 secret_key_in_url)', async () => {
    await problem(await suggest({}, { key: keys.secret! }), 403, 'secret_key_in_url')
  })

  it('lets a preflight through without a key', async () => {
    const res = await http.options('/v1/suggest', { headers: { 'Origin': 'https://shop.example', 'Access-Control-Request-Method': 'GET' } })
    expect(res.status).toBeLessThan(400)
  })

  it('limits each key to its own budget, answering 429 rate_limited with Retry-After', async () => {
    const limiters = (config.security as { rateLimiters: Record<string, { limit: unknown }> }).rateLimiters
    const before = limiters.v1!.limit
    limiters.v1!.limit = { max: 2, per: 'second' }
    try {
      const burst = (await createApiKey({ owner, name: 'Burst', kind: 'secret', scopes: ['geocode'] })).plaintext
      const other = (await createApiKey({ owner, name: 'Other', kind: 'secret', scopes: ['geocode'] })).plaintext
      expect((await suggest({ 'X-MapsHQ-Key': burst })).status).toBe(200)
      expect((await suggest({ 'X-MapsHQ-Key': burst })).status).toBe(200)
      const refused = await suggest({ 'X-MapsHQ-Key': burst })
      await problem(refused, 429, 'rate_limited')
      expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
      expect(refused.headers.get('ratelimit-limit')).toBe('2')
      expect((await suggest({ 'X-MapsHQ-Key': other })).status).toBe(200) // its own budget
    }
    finally {
      limiters.v1!.limit = before
    }
  })
})
