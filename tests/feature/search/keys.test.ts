import { beforeAll, describe, expect, it } from 'bun:test'
import { createApiKey, revokeApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { invalidateEntitlements } from '@stacksjs/payments'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { featureProject, testProject } from '../../fixtures/keys'
import { sampleDocuments } from '../../fixtures/sample'

let owner = { type: 'Project', id: 0 }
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
    owner = { type: 'Project', id: (await featureProject()).projectId }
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

  it('refuses a key whose project is gone (401 invalid_key)', async () => {
    const orphan = (await createApiKey({ owner: { type: 'Project', id: 999_999 }, name: 'Orphan', kind: 'secret', scopes: ['geocode'] })).plaintext
    await problem(await suggest({ 'X-MapsHQ-Key': orphan }), 401, 'invalid_key')
  })

  it('limits each key to its own budget, sized by the team\'s plan, answering 429 rate_limited with Retry-After', async () => {
    // The plan's `ratePerSecond` in config/saas.ts is the limit: changing it there changes enforcement (#76).
    const free = (config.saas as { plans: Array<{ key?: string, limits?: Record<string, number | null> }> }).plans.find(plan => plan.key === 'free')!
    const before = free.limits!.ratePerSecond
    free.limits!.ratePerSecond = 2
    invalidateEntitlements()
    try {
      // A team with no subscription is on Free, whose limit is the one changed above.
      const onFree = { type: 'Project', id: (await testProject('Free Plan')).projectId }
      const burst = (await createApiKey({ owner: onFree, name: 'Burst', kind: 'secret', scopes: ['geocode'] })).plaintext
      const other = (await createApiKey({ owner: onFree, name: 'Other', kind: 'secret', scopes: ['geocode'] })).plaintext
      expect((await suggest({ 'X-MapsHQ-Key': burst })).status).toBe(200)
      expect((await suggest({ 'X-MapsHQ-Key': burst })).status).toBe(200)
      const refused = await suggest({ 'X-MapsHQ-Key': burst })
      await problem(refused, 429, 'rate_limited')
      expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
      expect(refused.headers.get('ratelimit-limit')).toBe('2')
      expect((await suggest({ 'X-MapsHQ-Key': other })).status).toBe(200) // its own budget
    }
    finally {
      free.limits!.ratePerSecond = before!
      invalidateEntitlements()
    }
  })
})
