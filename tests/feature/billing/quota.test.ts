import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { parseUsageHeader } from '@stacksjs/hq/meter'
import { invalidateEntitlements } from '@stacksjs/payments'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { dailyCounter, flushUsage, resetUsageMeters, usageCounter } from '../../../app/Billing/meter'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { setAddressStore } from '../../../app/Search/runtime'
import { freshBillingState } from '../../fixtures/billing'
import { testProject } from '../../fixtures/keys'
import { sampleDocuments, sampleStore } from '../../fixtures/sample'

/**
 * Quotas (#80): a Free team is refused at its monthly allowance with 429
 * `quota_exceeded`, an upgrade link and the reset date; a paid team keeps
 * being served and is reported `over`. Each billing meter is decided on its
 * own, a call inside a running session is never refused, and a request that
 * fails gives its unit back.
 */

type Plan = { key: string, limits: Record<string, number | null> }
const plans = (): Plan[] => (config.saas as unknown as { plans: Plan[] }).plans
const plan = (key: string): Plan => plans().find(p => p.key === key)!

const FREE = { sessions: 2, requests: 3 }
const PRO_REQUESTS = 2

let seq = 0

/** A fresh team, on Free unless `plan` names a price, with one key. */
async function team(options: { plan?: string, status?: string } = {}): Promise<{ teamId: number, headers: { 'X-MapsHQ-Key': string } }> {
  seq += 1
  const { teamId, projectId } = await testProject(`Quota ${seq}`)
  if (options.plan)
    await subscribe(teamId, options.plan, options.status)
  const { plaintext } = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'quota', kind: 'secret', scopes: ['geocode'] })
  return { teamId, headers: { 'X-MapsHQ-Key': plaintext } }
}

async function subscribe(teamId: number, priceKey: string, status = 'active'): Promise<void> {
  await db.insertInto('subscriptions').values({
    type: 'default',
    plan: priceKey,
    provider_id: `sub_quota_${teamId}_${status}_${Math.random()}`,
    provider_status: status,
    unit_price: 0,
    provider_type: 'stripe',
    owner_type: 'team',
    owner_id: String(teamId),
  } as never).execute()
  invalidateEntitlements({ type: 'team', id: teamId })
}

const search = (headers: Record<string, string>) => http.get('/v1/search', { query: { q: 'pennsylvania' }, headers })
const reverse = (headers: Record<string, string>) => http.get('/v1/reverse', { query: { lat: '38.9', lng: '-77.04' }, headers })
const suggest = (headers: Record<string, string>, token?: string) => http.get('/v1/suggest', { query: token ? { q: 'pennsy', session_token: token } : { q: 'pennsy' }, headers })

async function monthly(teamId: number, meter: 'sessions' | 'requests'): Promise<number> {
  await flushUsage()
  return usageCounter.read(teamId, meter)
}

function startOfNextMonth(): string {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString()
}

describe('quota policy (#80)', () => {
  const before = new Map<string, Record<string, number | null>>()

  beforeAll(async () => {
    await freshBillingState('quota-sample')
    for (const key of ['free', 'pro']) before.set(key, { ...plan(key).limits })
    Object.assign(plan('free').limits, FREE)
    plan('pro').limits.requests = PRO_REQUESTS
    invalidateEntitlements()
  }, 60_000)

  beforeEach(() => resetThrottle())

  afterAll(async () => {
    for (const [key, limits] of before) Object.assign(plan(key).limits, limits)
    invalidateEntitlements()
    await flushUsage()
  })

  it('refuses a Free team at its allowance with 429, an upgrade link and the reset date', async () => {
    const { teamId, headers } = await team()
    const states: string[] = []
    for (let i = 0; i < FREE.requests; i++) {
      const res = await search(headers)
      expect(res.status).toBe(200)
      states.push(parseUsageHeader(res.headers.get('X-HQ-Usage'))!.state)
    }
    // 2 of 3 is under the 80% warning; the unit that reaches the cap is still served.
    expect(states).toEqual(['ok', 'ok', 'over'])

    const refused = await search(headers)
    expect(refused.status).toBe(429)
    expect(refused.headers.get('Content-Type')).toBe('application/problem+json')
    const body = await refused.json() as Record<string, unknown>
    expect(body).toMatchObject({ code: 'quota_exceeded', status: 429, upgrade_url: config.mapshq.quota.upgradeUrl, reset_at: startOfNextMonth() })
    expect(String(body.detail)).toContain('requests')
    const retryAfter = Number(refused.headers.get('Retry-After'))
    expect(Math.abs(Date.now() + retryAfter * 1000 - Date.parse(startOfNextMonth()))).toBeLessThan(5_000)
    expect(parseUsageHeader(refused.headers.get('X-HQ-Usage'))).toMatchObject({ meter: 'requests', used: FREE.requests, limit: FREE.requests, state: 'over', upgradeUrl: config.mapshq.quota.upgradeUrl })

    // The refusal is not billed.
    expect(await monthly(teamId, 'requests')).toBe(FREE.requests)
  })

  it('decides each billing meter on its own', async () => {
    const { teamId, headers } = await team()
    for (let i = 0; i < FREE.requests; i++)
      expect((await reverse(headers)).status).toBe(200)
    // Requests are spent: search (a request) is refused, a typeahead session is not.
    expect((await search(headers)).status).toBe(429)
    expect((await suggest(headers)).status).toBe(429) // no session_token: billed as a request
    expect((await suggest(headers, crypto.randomUUID())).status).toBe(200)
    expect(await monthly(teamId, 'sessions')).toBe(1)
    expect(await monthly(teamId, 'requests')).toBe(FREE.requests)
  })

  it('never refuses a call inside a session already counted, only the next session', async () => {
    const { teamId, headers } = await team()
    const first = crypto.randomUUID()
    const second = crypto.randomUUID()
    expect((await suggest(headers, first)).status).toBe(200)
    expect((await suggest(headers, second)).status).toBe(200)
    // Both sessions are paid for: their remaining calls cost nothing and pass.
    for (let i = 0; i < 4; i++) {
      const res = await suggest(headers, i % 2 ? first : second)
      expect(res.status).toBe(200)
      expect(res.headers.get('X-MapsHQ-Billable')).toBe('none')
    }
    expect((await suggest(headers, crypto.randomUUID())).status).toBe(429)
    expect(await monthly(teamId, 'sessions')).toBe(FREE.sessions)
  })

  it('gives back the unit of a request that fails', async () => {
    const { teamId, headers } = await team()
    const tooLong = 'x'.repeat(config.mapshq.suggest.maxLength + 1)
    for (let i = 0; i < 5; i++)
      expect((await http.get('/v1/suggest', { query: { q: tooLong }, headers })).status).toBe(400)
    for (let i = 0; i < FREE.requests; i++)
      expect((await search(headers)).status).toBe(200)
    expect((await search(headers)).status).toBe(429)
    expect(await monthly(teamId, 'requests')).toBe(FREE.requests)
  })

  it('serves a paid team past its allowance and reports it over', async () => {
    const { teamId, headers } = await team({ plan: 'mapshq_pro_monthly' })
    const used: Array<{ status: number, state?: string, upgrade?: string | null }> = []
    for (let i = 0; i < PRO_REQUESTS + 3; i++) {
      const res = await search(headers)
      const usage = parseUsageHeader(res.headers.get('X-HQ-Usage'))
      used.push({ status: res.status, state: usage?.state, upgrade: usage?.upgradeUrl })
    }
    expect(used.every(u => u.status === 200 && u.upgrade === null)).toBe(true)
    expect(used.slice(PRO_REQUESTS - 1).every(u => u.state === 'over')).toBe(true)
    expect(await monthly(teamId, 'requests')).toBe(PRO_REQUESTS + 3)
  })

  it('serves a Free team again as soon as it upgrades', async () => {
    const { teamId, headers } = await team()
    for (let i = 0; i < FREE.requests; i++)
      await search(headers)
    expect((await search(headers)).status).toBe(429)
    await subscribe(teamId, 'mapshq_pro_monthly')
    const res = await search(headers)
    expect(res.status).toBe(200)
    expect(parseUsageHeader(res.headers.get('X-HQ-Usage'))).toMatchObject({ state: 'over', limit: PRO_REQUESTS, upgradeUrl: null })
  })

  it('keeps paid limits while a renewal is past due, and drops to Free when Stripe gives up', async () => {
    const { teamId, headers } = await team({ plan: 'mapshq_pro_monthly', status: 'past_due' })
    for (let i = 0; i < FREE.requests + 1; i++)
      expect((await search(headers)).status).toBe(200)
    await db.updateTable('subscriptions').set({ provider_status: 'unpaid' } as never).where('owner_id', '=', String(teamId)).execute()
    invalidateEntitlements({ type: 'team', id: teamId })
    expect((await search(headers)).status).toBe(429)
  })

  it('counts only the current month', async () => {
    const { teamId, headers } = await team()
    // A month spent in full before this one changes nothing now.
    const last = new Date()
    last.setUTCDate(1)
    last.setUTCMonth(last.getUTCMonth() - 1)
    const period = last.toISOString().slice(0, 7)
    await db.insertInto('usage_counters').values({ owner: String(teamId), meter: 'requests', period, used: 1_000 } as never).execute()
    for (let i = 0; i < FREE.requests; i++)
      expect((await search(headers)).status).toBe(200)
    expect((await search(headers)).status).toBe(429)
  })

  it('starts from the stored total, so a restarted process does not re-admit a spent team', async () => {
    const { teamId, headers } = await team()
    const period = new Date().toISOString().slice(0, 7)
    await db.insertInto('usage_counters').values({ owner: String(teamId), meter: 'requests', period, used: FREE.requests } as never).execute()
    expect((await search(headers)).status).toBe(429)
  })
})
