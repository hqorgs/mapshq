import type { AnalyticsHqEventInput } from '@stacksjs/analytics'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { invalidateEntitlements } from '@stacksjs/payments'
import { resetRateLimiters } from '@stacksjs/router'
import { http } from '@stacksjs/testing'
import { setProductEventSender } from '../../app/Analytics/events'
import { flushUsage, usageCounter } from '../../app/Billing/meter'
import { demoKeyOptions } from '../../app/Commands/MapsDemoKey'
import { demoKeyId, resetDemoKey } from '../../app/Support/demoKey'
import { freshBillingState } from '../fixtures/billing'
import { testKey, testProject } from '../fixtures/keys'

/**
 * The home page's live demo (#115) on the server: the key `buddy
 * maps:demo-key` makes, known by id once configured; each visitor's own
 * budget of it; and one `demo_query` product event per session it starts,
 * with nothing of the query in it.
 */

const sent: AnalyticsHqEventInput[] = []
const analytics = config.analytics as { drivers: { analyticshq: { siteId: string } } }
const demo = config.mapshq.demo as { key: string, perSecond: number, origins: string[] }
const original = { siteId: analytics.drivers.analyticshq.siteId, key: demo.key, perSecond: demo.perSecond }
let previousSender: ReturnType<typeof setProductEventSender>
let demoKey = ''
let demoKeyRecordId = 0
let demoTeamId = 0
let secretHeaders: Record<string, string> = {}

const fromSite = (ip: string, token = crypto.randomUUID()) => ({
  query: { q: 'pennsy', key: demoKey, session_token: token },
  headers: { 'Origin': 'https://mapshq.org', 'CF-Connecting-IP': ip },
})
const demoQueries = () => sent.filter(event => event.event === 'demo_query')
const settle = () => new Promise(resolve => setTimeout(resolve, 30))

beforeAll(async () => {
  await freshBillingState('home-demo')
  analytics.drivers.analyticshq.siteId = 'site-test'
  previousSender = setProductEventSender(async (input) => {
    sent.push(input)
    return { sent: true, status: 202 }
  })
  // A Free team, like the one the site's key belongs to.
  const { projectId, teamId } = await testProject('Home demo')
  demoTeamId = teamId
  const created = await createApiKey(demoKeyOptions(projectId))
  demoKey = created.plaintext
  demoKeyRecordId = created.key.id
  secretHeaders = (await testKey(['geocode'])).headers
  demo.key = demoKey
  resetDemoKey()
}, 60_000)

afterAll(() => {
  analytics.drivers.analyticshq.siteId = original.siteId
  demo.key = original.key
  demo.perSecond = original.perSecond
  resetDemoKey()
  setProductEventSender(previousSender)
})

beforeEach(() => {
  sent.length = 0
  resetRateLimiters()
})

describe('the demo key (#115)', () => {
  it('is a geocode+tiles publishable key, limited to the site\'s origins', async () => {
    const options = demoKeyOptions(1)
    expect(options).toMatchObject({ kind: 'publishable', scopes: ['geocode', 'tiles'], allowedOrigins: demo.origins })
    expect(demo.origins).toContain('https://mapshq.org')
    const res = await http.get('/v1/suggest', { query: { q: 'pennsy', key: demoKey }, headers: { Origin: 'https://shop.example' } })
    expect(res.status).toBe(403)
  })

  it('is known by id once configured, and not at all when it is not', async () => {
    expect(await demoKeyId()).toBe(demoKeyRecordId)
    demo.key = ''
    try {
      expect(await demoKeyId()).toBeNull()
    }
    finally {
      demo.key = demoKey
    }
    demo.key = 'mapshq_pk_not_a_key'
    try {
      expect(await demoKeyId()).toBeNull()
    }
    finally {
      demo.key = demoKey
      resetDemoKey()
    }
  })

  it('counts one demo_query per session it starts, with no properties', async () => {
    const token = crypto.randomUUID()
    expect((await http.get('/v1/suggest', fromSite('203.0.113.1', token))).status).toBe(200)
    expect((await http.get('/v1/suggest', { ...fromSite('203.0.113.1', token), query: { ...fromSite('203.0.113.1', token).query, q: 'pennsyl' } })).status).toBe(200)
    await settle()
    expect(demoQueries()).toEqual([{ siteId: 'site-test', event: 'demo_query' }])
  })

  it('counts nothing for another key\'s sessions', async () => {
    const res = await http.get('/v1/suggest', { query: { q: 'pennsy', session_token: crypto.randomUUID() }, headers: secretHeaders })
    expect(res.status).toBe(200)
    await settle()
    expect(demoQueries()).toEqual([])
  })

  it('is never refused a typeahead session for the month, and is for anything else (#359)', async () => {
    const free = (config.saas as unknown as { plans: Array<{ key: string, limits: Record<string, number | null> }> }).plans.find(p => p.key === 'free')!.limits
    const before = { ...free }
    Object.assign(free, { sessions: 1, requests: 1 })
    invalidateEntitlements()
    try {
      const sessions = await usageCounter.read(demoTeamId, 'sessions')
      for (const ip of ['203.0.113.21', '203.0.113.22', '203.0.113.23'])
        expect((await http.get('/v1/suggest', fromSite(ip))).status).toBe(200)
      await flushUsage()
      expect(await usageCounter.read(demoTeamId, 'sessions')).toBe(sessions)
      // Without a session each call is a request, which the month still limits.
      const { headers } = fromSite('203.0.113.24')
      const plain = async () => (await http.get('/v1/suggest', { query: { q: 'pennsy', key: demoKey }, headers })).status
      expect([await plain(), await plain()]).toEqual([200, 429])
    }
    finally {
      Object.assign(free, before)
      invalidateEntitlements()
    }
  })

  it('gives each visitor a budget of their own', async () => {
    demo.perSecond = 2
    try {
      const first = await http.get('/v1/suggest', fromSite('203.0.113.7'))
      const second = await http.get('/v1/suggest', fromSite('203.0.113.7'))
      const third = await http.get('/v1/suggest', fromSite('203.0.113.7'))
      expect([first.status, second.status, third.status]).toEqual([200, 200, 429])
      expect(await third.json()).toMatchObject({ code: 'rate_limited' })
      expect(third.headers.get('RateLimit-Limit')).toBe('2')
      // Another visitor on the same key is not refused for the first one's typing.
      expect((await http.get('/v1/suggest', fromSite('198.51.100.4'))).status).toBe(200)
    }
    finally {
      demo.perSecond = original.perSecond
    }
  })
})
