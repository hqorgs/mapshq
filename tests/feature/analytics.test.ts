import type { AnalyticsHqEventInput, TrackAnalyticsHqOptions } from '@stacksjs/analytics'
import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { injectAnalyticsHead, injectsAnalyticsHead } from '@stacksjs/analytics'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { http } from '@stacksjs/testing'
import analyticsConfig from '../../config/analytics'
import { allowedProperties, setProductEventSender, trackProductEvent, upgradeOf } from '../../app/Analytics/events'
import { noteFirstRequest, resetFirstRequests } from '../../app/Analytics/first-request'
import { forbiddenFieldsIn } from '../../app/Support/privacy'
import { freshBillingState } from '../fixtures/billing'
import { featureProject, testKey } from '../fixtures/keys'

/**
 * AnalyticsHQ (#103): the page tag on public and dashboard pages but not on
 * pages whose path carries a secret, and server-side product events that are
 * counts with no identifiers, query text, addresses, emails or keys.
 */

const sent: Array<{ input: AnalyticsHqEventInput, options?: TrackAnalyticsHqOptions }> = []
const analytics = config.analytics as { drivers: { analyticshq: { siteId: string } } }
const originalSiteId = analytics.drivers.analyticshq.siteId
let previousSender: ReturnType<typeof setProductEventSender>

beforeAll(() => {
  analytics.drivers.analyticshq.siteId = 'site-test'
  previousSender = setProductEventSender(async (input, options) => {
    sent.push({ input, options })
    return { sent: true, status: 202 }
  })
})

afterAll(() => {
  analytics.drivers.analyticshq.siteId = originalSiteId
  setProductEventSender(previousSender)
})

beforeEach(() => {
  sent.length = 0
})

describe('page tag (#103)', () => {
  it('tags marketing, docs and dashboard pages and leaves secret-bearing paths alone', () => {
    for (const path of ['/', '/pricing', '/docs/quickstart', '/dashboard', '/dashboard/keys', '/register'])
      expect(injectsAnalyticsHead(analyticsConfig, path)).toBe(true)
    for (const path of ['/password/reset/0123abcd', '/auth/magic/token', '/invitations/abc', '/cli/connect', '/admin/customers/4'])
      expect(injectsAnalyticsHead(analyticsConfig, path)).toBe(false)
  })

  it('honours Do Not Track', () => {
    expect(analyticsConfig.drivers.analyticshq.respectDnt).toBe(true)
  })

  it('adds one deferred script and nothing else: no inline code, no cookie', async () => {
    // Every environment, so the tag is there to look at; production and staging only, live.
    const live = { ...analyticsConfig, environments: undefined, drivers: { analyticshq: { ...analyticsConfig.drivers.analyticshq, siteId: 'site-test' } } }
    const page = '<!doctype html><html><head><title>MapsHQ</title></head><body><h1>Pricing</h1></body></html>'
    const res = await injectAnalyticsHead(new Request('https://mapshq.org/pricing'), new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }), live as never)
    expect(res).toBeDefined()
    const html = await res!.text()
    const scripts = html.match(/<script\b[^>]*>[\s\S]*?<\/script>/g) ?? []
    expect(scripts).toHaveLength(1)
    // Deferred, so it never holds up the first paint (#130), and external, so it runs nothing inline.
    expect(scripts[0]).toMatch(/^<script\b[^>]*\bsrc="https:\/\/analyticshq\.org\/script\.js"/)
    expect(scripts[0]).toMatch(/\bdefer\b/)
    expect(scripts[0]).toMatch(/><\/script>$/)
    // Cookieless: AnalyticsHQ's tracker writes nothing to the device (its PRIVACY.md, enforced by its privacy-guardrails test), and the page gains no cookie here.
    expect(res!.headers.get('set-cookie')).toBeNull()
    expect(html).not.toMatch(/document\.cookie|localStorage|sessionStorage/)
  })
})

describe('product events (#103)', () => {
  it('sends only allowed properties with allowed values', () => {
    expect(allowedProperties('key_created', { kind: 'secret' })).toEqual({ kind: 'secret' })
    expect(allowedProperties('key_created', { kind: 'mapshq_sk_live_abc' })).toEqual({})
    expect(allowedProperties('upgrade_completed', { plan: 'business', from: 'pro', email: 'a@b.c' } as never)).toEqual({ plan: 'business', from: 'pro' })
    expect(allowedProperties('signup_completed', { q: '10 Downing Street' } as never)).toEqual({})
  })

  it('sends through AnalyticsHQ in the configured environments, and nothing without a site id', async () => {
    expect(await trackProductEvent('key_created', { kind: 'publishable', name: 'Checkout' } as never)).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.input).toEqual({ siteId: 'site-test', event: 'key_created', properties: { kind: 'publishable' } })
    expect(sent[0]!.options?.environments).toEqual(['production', 'staging'])
    expect(forbiddenFieldsIn(sent[0]!.input)).toEqual([])

    analytics.drivers.analyticshq.siteId = ''
    try {
      expect(await trackProductEvent('signup_completed')).toBe(false)
    }
    finally {
      analytics.drivers.analyticshq.siteId = 'site-test'
    }
    expect(sent).toHaveLength(1)
  })

  it('warns when an event is refused, since production keeps no debug lines', async () => {
    const warn = spyOn(log, 'warn').mockImplementation(async () => {})
    const refused = setProductEventSender(async () => ({ sent: false, reason: 'missing_read_key' }))
    try {
      expect(await trackProductEvent('signup_completed')).toBe(false)
      expect(warn.mock.calls.map(call => String(call[0]))).toEqual(['[analytics] signup_completed not sent: missing_read_key'])
      setProductEventSender(async () => ({ sent: false, reason: 'environment_excluded' }))
      expect(await trackProductEvent('signup_completed')).toBe(false)
      expect(warn).toHaveBeenCalledTimes(1)
    }
    finally {
      setProductEventSender(refused)
      warn.mockRestore()
    }
  })

  it('never throws when sending fails', async () => {
    const failing = setProductEventSender(async () => {
      throw new Error('network down')
    })
    try {
      expect(await trackProductEvent('signup_completed')).toBe(false)
    }
    finally {
      setProductEventSender(failing)
    }
  })

  it('counts an upgrade when a higher paid plan comes into force, not when a payment recovers', () => {
    expect(upgradeOf({ status: 'active', plan: 'pro', previousStatus: null, previousPlan: null })).toEqual({ plan: 'pro', from: 'free' })
    expect(upgradeOf({ status: 'active', plan: 'pro', previousStatus: 'incomplete', previousPlan: 'pro' })).toEqual({ plan: 'pro', from: 'free' })
    expect(upgradeOf({ status: 'active', plan: 'business', previousStatus: 'active', previousPlan: 'pro' })).toEqual({ plan: 'business', from: 'pro' })
    expect(upgradeOf({ status: 'active', plan: 'pro', previousStatus: 'canceled', previousPlan: 'pro' })).toEqual({ plan: 'pro', from: 'free' })
    expect(upgradeOf({ status: 'active', plan: 'pro', previousStatus: 'past_due', previousPlan: 'pro' })).toBeNull()
    expect(upgradeOf({ status: 'active', plan: 'pro', previousStatus: 'active', previousPlan: 'business' })).toBeNull()
    expect(upgradeOf({ status: 'incomplete', plan: 'pro', previousStatus: null, previousPlan: null })).toBeNull()
    expect(upgradeOf({ status: 'canceled', plan: 'pro', previousStatus: 'active', previousPlan: 'pro' })).toBeNull()
  })
})

describe('first request (#103)', () => {
  let headers: Record<string, string>
  let teamId: number

  beforeAll(async () => {
    await freshBillingState('analytics-test')
    headers = (await testKey()).headers
    teamId = (await featureProject()).teamId
  }, 60_000)

  beforeEach(async () => {
    resetFirstRequests()
    await db.updateTable('teams').set({ first_request_at: null } as never).where('id', '=', teamId).execute()
  })

  const firstRequestAt = async (): Promise<unknown> =>
    (await db.selectFrom('teams').select(['first_request_at']).where('id', '=', teamId).executeTakeFirst() as { first_request_at: unknown } | undefined)?.first_request_at

  it('records the team\'s first answered /v1 request once and sends first_request once', async () => {
    const first = await http.get('/v1/search', { query: { q: 'Downing Street' }, headers })
    expect(first.status).toBe(200)
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(await firstRequestAt()).toBeTruthy()
    expect(sent.filter(e => e.input.event === 'first_request')).toEqual([
      expect.objectContaining({ input: { siteId: 'site-test', event: 'first_request', properties: { endpoint: 'geocode_requests' } } }),
    ])

    // Another process that has not seen the team yet: the update finds the column set.
    resetFirstRequests()
    await http.get('/v1/search', { query: { q: 'Baker Street' }, headers })
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(sent.filter(e => e.input.event === 'first_request')).toHaveLength(1)
  })

  it('does not count refused requests or the dashboard playground', async () => {
    expect(await noteFirstRequest({ teamId, endpoint: 'geocode_requests', status: 429, source: 'api' })).toBe(false)
    expect(await noteFirstRequest({ teamId, endpoint: 'geocode_requests', status: 200, source: 'playground' })).toBe(false)
    expect(await firstRequestAt()).toBeNull()
    expect(await noteFirstRequest({ teamId, endpoint: 'geocode_requests', status: 200, source: 'api' })).toBe(true)
    expect(await noteFirstRequest({ teamId, endpoint: 'geocode_requests', status: 200, source: 'api' })).toBe(false)
    expect(sent).toHaveLength(1)
  })
})
