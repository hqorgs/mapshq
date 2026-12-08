import { beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { flushUsage } from '../../../app/Billing/meter'
import { forgetResults } from '../../../app/Search/ResultCache'
import { setAddressStore } from '../../../app/Search/runtime'
import { freshBillingState } from '../../fixtures/billing'
import { testProject } from '../../fixtures/keys'
import { sampleStore } from '../../fixtures/sample'

const REPLAY = { 'X-MapsHQ-Edge': 'replay', 'X-MapsHQ-Edge-Results': '2' }

describe('the origin\'s half of the API edge cache (#62)', () => {
  let auth: Record<string, string> = {}
  let keyId = 0

  async function billed(meter: string): Promise<number> {
    await flushUsage()
    const rows = await db.selectFrom('usage_daily').selectAll().where('api_key_id', '=', keyId).where('meter', '=', meter).execute() as Array<{ count: number }>
    return rows.reduce((sum, row) => sum + Number(row.count), 0)
  }

  beforeAll(async () => {
    await freshBillingState('edge-origin-sample')
    // A release with an id, as production serves: the edge tags and keys answers by it.
    setAddressStore(sampleStore(), { id: 'edge-r1', sources: new Set() })
    const { projectId } = await testProject('Edge Origin', { plan: 'mapshq_business_monthly' })
    const created = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'edge', kind: 'secret', scopes: ['geocode'] })
    auth = { 'X-MapsHQ-Key': created.plaintext }
    keyId = created.key.id
  }, 60_000)

  beforeEach(() => {
    resetThrottle()
    forgetResults()
  })

  it('marks the shared answer for the edge, tagged with its release, and keeps browsers private', async () => {
    for (const path of ['/v1/suggest?q=downing', '/v1/search?q=downing+street']) {
      const response = await http.get(path, { headers: auth })
      expect(response.status).toBe(200)
      expect(response.headers.get('x-mapshq-release')).toBe('edge-r1')
      expect(response.headers.get('cdn-cache-control')).toBe(`public, max-age=${config.mapshq.edge.cacheSeconds}`)
      expect(response.headers.get('cache-tag')).toBe('mapshq-release-edge-r1')
      expect(response.headers.get('cache-control')).toBe('private, max-age=60')
    }
  })

  it('does not mark an answer biased by the caller\'s own address', async () => {
    const response = await http.get('/v1/suggest?q=downing&proximity=ip', { headers: auth })
    expect(response.status).toBe(200)
    expect(response.headers.get('cdn-cache-control')).toBeNull()
    expect(response.headers.get('cache-tag')).toBeNull()
  })

  it('marks nothing without a release to tag it with', async () => {
    setAddressStore(sampleStore())
    try {
      const response = await http.get('/v1/suggest?q=downing', { headers: auth })
      expect(response.status).toBe(200)
      expect(response.headers.get('cdn-cache-control')).toBeNull()
    }
    finally {
      setAddressStore(sampleStore(), { id: 'edge-r1', sources: new Set() })
    }
  })

  it('marks nothing when the edge keeps nothing', async () => {
    const edge = config.mapshq.edge
    const seconds = edge.cacheSeconds
    edge.cacheSeconds = 0
    try {
      const response = await http.get('/v1/suggest?q=downing', { headers: auth })
      expect(response.headers.get('cdn-cache-control')).toBeNull()
    }
    finally {
      edge.cacheSeconds = seconds
    }
  })

  it('bills a replayed suggest as the session it belongs to, without answering', async () => {
    const token = crypto.randomUUID()
    const before = await billed('suggest_sessions')
    for (let i = 0; i < 3; i++) {
      const response = await http.get(`/v1/suggest?q=downing&session_token=${token}`, { headers: { ...auth, ...REPLAY } })
      expect(response.status).toBe(204)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.text()).toBe('')
    }
    expect(await billed('suggest_sessions')).toBe(before + 1)
  })

  it('bills a replayed search per request', async () => {
    const before = await billed('geocode_requests')
    const response = await http.get('/v1/search?q=downing+street', { headers: { ...auth, ...REPLAY } })
    expect(response.status).toBe(204)
    expect(await billed('geocode_requests')).toBe(before + 1)
  })

  it('refuses a replay the way it refuses the request', async () => {
    expect((await http.get('/v1/suggest?q=downing', { headers: REPLAY })).status).toBe(401)
    expect((await http.get('/v1/suggest?q=downing', { headers: { 'X-MapsHQ-Key': 'mapshq_sk_nope', ...REPLAY } })).status).toBe(401)
  })
})
