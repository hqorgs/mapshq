import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { resetRateLimiters } from '@stacksjs/router'
import { emailsTo, http, mailFake, restoreMail } from '@stacksjs/testing'
import { prefixStreams } from '../../../app/Search/loadtest'
import { clearReview, clearThrottle, isKeyThrottled, markReviewed, scanKey } from '../../../app/Security/abuse'
import { windowCounts, windowStart } from '../../../app/Security/enumeration'
import { houseNumberWalk, prefixSweep } from '../../../app/Security/simulate'
import { freshBillingState } from '../../fixtures/billing'
import { testProject } from '../../fixtures/keys'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

/**
 * Enumeration detection end to end (#67): requests through `/v1` are counted
 * per key, the scan scores the window and acts (record, throttle, suspend),
 * and nothing it keeps holds query text.
 */

const abuse = config.mapshq.abuse
const ALERTS = 'abuse-alerts@example.test'
let seq = 0

interface Key { id: number, teamId: number, headers: { 'X-MapsHQ-Key': string }, owner: string }

/** A Business team with an owner and one key. */
async function key(scopes: string[] = ['geocode']): Promise<Key> {
  seq += 1
  const { teamId, projectId } = await testProject(`Abuse ${seq}`, { plan: 'mapshq_business_monthly' })
  const owner = `abuse-owner${seq}@example.test`
  const user = await User.create({ name: `Owner ${seq}`, email: owner, password: 'correct horse battery staple' })
  await TeamMember.create({ team_id: teamId, user_id: user.id, role: 'owner', status: 'active' })
  const created = await createApiKey({ owner: { type: 'Project', id: projectId }, name: `abuse ${seq}`, kind: 'secret', scopes })
  return { id: created.key.id, teamId, headers: { 'X-MapsHQ-Key': created.plaintext }, owner }
}

const suggest = (k: Key, query: Record<string, string>) => http.get('/v1/suggest', { query, headers: k.headers })

/** Send each query, then wait until the after-response counting has landed. */
async function send(k: Key, queries: Array<Record<string, string>>): Promise<void> {
  for (const query of queries) {
    const res = await suggest(k, query)
    expect(res.status).toBe(200)
  }
  const window = windowStart(Date.now())
  for (let i = 0; i < 100 && (await windowCounts(k.id, window)).requests < queries.length; i++)
    await Bun.sleep(10)
}

const signals = async (keyId: number) => await db.selectFrom('abuse_signals').selectAll().where('api_key_id', '=', keyId).execute() as Array<Record<string, any>>

describe('enumeration detection (#67)', () => {
  let before: { windowMinutes: number, alertEmail: string }

  beforeAll(async () => {
    await freshBillingState('abuse-sample')
    before = { windowMinutes: abuse.windowMinutes, alertEmail: abuse.alertEmail }
    // One window for the whole file, so a run can never straddle two.
    Object.assign(abuse, { windowMinutes: 24 * 60, alertEmail: ALERTS })
  }, 60_000)

  beforeEach(() => {
    mailFake()
    resetThrottle()
    resetRateLimiters()
  })

  afterAll(() => {
    restoreMail()
    Object.assign(abuse, before)
  })

  it('flags and throttles an alphabetical prefix sweep, records why, and slows the key to the throttled rate', async () => {
    const k = await key()
    await send(k, prefixSweep(150).map(q => ({ q })))
    const result = await scanKey(k.id, windowStart(Date.now()))
    expect(result).toMatchObject({ action: 'throttled', acted: true })

    const [row] = await signals(k.id)
    expect(row).toMatchObject({ action: 'throttled', requests: 150, team_id: k.teamId })
    expect(Number(row!.score)).toBeGreaterThanOrEqual(abuse.thresholds.throttle)
    const breakdown = typeof row!.breakdown === 'string' ? JSON.parse(row!.breakdown) : row!.breakdown
    expect(breakdown.signals.prefixSequence).toBe(1)
    expect(breakdown.counts.requests).toBe(150)
    // Nothing kept names a query.
    const stored = JSON.stringify(row)
    for (const q of ['aaa', 'aab', 'aez', 'afr'])
      expect(stored.includes(`"${q}"`)).toBe(false)
    expect(emailsTo(ALERTS)).toHaveLength(1)
    expect(emailsTo(k.owner)).toHaveLength(0)

    expect(await isKeyThrottled(k.id)).toBe(true)
    const statuses: number[] = []
    for (let i = 0; i < 3; i++) statuses.push((await suggest(k, { q: 'rue de rivoli' })).status)
    expect(statuses[0]).toBe(200)
    expect(statuses.slice(1)).toContain(429)

    // A second scan of the same window does not act twice.
    expect(await scanKey(k.id, windowStart(Date.now()))).toMatchObject({ acted: false })
    expect(await signals(k.id)).toHaveLength(1)
    await clearThrottle(k.id)
  })

  it('flags a house-number walk on one street', async () => {
    const k = await key()
    await send(k, houseNumberWalk('rue de rivoli', 120).map(q => ({ q })))
    const result = await scanKey(k.id, windowStart(Date.now()))
    expect(result.score.signals.houseNumberWalk).toBe(1)
    expect(['flagged', 'throttled']).toContain(result.action!)
    expect(await signals(k.id)).toHaveLength(1)
    await clearThrottle(k.id)
  })

  it('raises nothing for ordinary typeahead traffic', async () => {
    const k = await key()
    const addresses = ['12 rue de rivoli paris', '48 avenue de suffren paris', 'rue de la paix 3', '7 boulevard voltaire paris', '150 rue de vaugirard paris', '9 rue cler paris', '31 rue de grenelle paris']
    const typed = prefixStreams(addresses.map(q => ({ q })), { typoRate: 0.07 })
    const tokens = addresses.map(() => crypto.randomUUID())
    const queries = typed.map((q, i) => ({ q: q.q, session_token: tokens[Math.min(tokens.length - 1, Math.floor(i / 20))]!, lat: '48.86', lng: '2.34' }))
    expect(queries.length).toBeGreaterThan(abuse.minRequests)
    await send(k, queries)
    const result = await scanKey(k.id, windowStart(Date.now()))
    expect(result.action).toBeNull()
    expect(result.score.score).toBeLessThan(abuse.thresholds.flag)
    expect(await signals(k.id)).toHaveLength(0)
    expect(await isKeyThrottled(k.id)).toBe(false)
  })

  it('does not watch internal keys', async () => {
    const k = await key(['geocode', 'internal'])
    for (const q of prefixSweep(30)) expect((await suggest(k, { q })).status).toBe(200)
    await Bun.sleep(50)
    expect((await windowCounts(k.id, windowStart(Date.now()))).requests).toBe(0)
  })

  it('suspends a key throttled for several windows in a row and emails its owner', async () => {
    const k = await key()
    const size = abuse.windowMinutes * 60_000
    const window = windowStart(Date.now())
    // The windows just before this one were throttled already.
    for (let i = 1; i < abuse.suspendAfter; i++) {
      const stamp = new Date().toISOString()
      await db.insertInto('abuse_signals').values({ api_key_id: k.id, team_id: k.teamId, window_start: new Date(window - i * size).toISOString(), requests: 500, score: 0.9, breakdown: '{}', action: 'throttled', created_at: stamp, updated_at: stamp } as never).execute()
    }
    await send(k, prefixSweep(150, 'baa').map(q => ({ q })))
    expect(await scanKey(k.id, window)).toMatchObject({ action: 'suspended', acted: true })

    const row = await db.selectFrom('api_keys').select('suspended_at').where('id', '=', k.id).executeTakeFirst() as { suspended_at: unknown }
    expect(row.suspended_at).toBeTruthy()
    const mail = emailsTo(k.owner)
    expect(mail).toHaveLength(1)
    expect(String(mail[0]!.subject)).toContain('suspended')
    expect(emailsTo(ALERTS)).toHaveLength(1)

    const refused = await suggest(k, { q: 'rue de rivoli' })
    expect(refused.status).toBe(403)
    expect(JSON.stringify(await refused.json())).toContain('suspended')
    await clearThrottle(k.id)
  })

  it('counts a reviewed key\'s throttled windows afresh from the review', async () => {
    const k = await key()
    const size = abuse.windowMinutes * 60_000
    const window = windowStart(Date.now())
    for (let i = 1; i < abuse.suspendAfter; i++) {
      const stamp = new Date().toISOString()
      await db.insertInto('abuse_signals').values({ api_key_id: k.id, team_id: k.teamId, window_start: new Date(window - i * size).toISOString(), requests: 500, score: 0.9, breakdown: '{}', action: 'throttled', created_at: stamp, updated_at: stamp } as never).execute()
    }
    // Staff lifted the throttle after those windows (app/Admin/abuse.ts).
    await markReviewed(k.id, window - size + 1)
    await send(k, prefixSweep(150, 'caa').map(q => ({ q })))
    expect(await scanKey(k.id, window)).toMatchObject({ action: 'throttled', acted: true })
    const row = await db.selectFrom('api_keys').select('suspended_at').where('id', '=', k.id).executeTakeFirst() as { suspended_at: unknown }
    expect(row.suspended_at).toBeFalsy()
    await clearThrottle(k.id)
    await clearReview(k.id)
  })
})
