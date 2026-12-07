import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { Feature } from '@stacksjs/feature-flags'
import { invalidateEntitlements } from '@stacksjs/payments'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { actingAs, http } from '@stacksjs/testing'
import { resolve } from 'node:path'
import { entitlementsFor } from '../../app/Billing/entitlements'
import { flushUsage } from '../../app/Billing/meter'
import { clearUsageCache, usageReport } from '../../app/Billing/usage'
import { teamScope } from '../../app/Support/features'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }

/**
 * Feature flags in the admin area (#127), over Stacks feature flags. Staff
 * decide a flag for one account (until a date, or until reset) or roll it out
 * to a share of accounts, each with a reason other staff read. The one flag
 * MapsHQ ships, `internal-account` (#113), takes an account off its plan's cap
 * and out of overage billing while its traffic is still metered.
 */

type Plan = { key: string, limits: Record<string, number | null> }
const plan = (key: string): Plan => (config.saas as unknown as { plans: Plan[] }).plans.find(p => p.key === key)!

const TEST_FLAG = 'flag-test-rollout'

async function person(email: string): Promise<{ id: number }> {
  const user = await User.create({ name: email.split('@')[0], email, password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  return { id: Number(user.id) }
}

async function page(view: string, context: Record<string, unknown> = {}): Promise<{ status: number, html: string }> {
  const ctx: Record<string, unknown> = { params: {}, query: {}, ...context }
  const html = await renderTemplate(resolve('resources/views', view), { options: await loadStxConfig(), context: ctx })
  return { status: Number(ctx.__stxResponseStatus ?? 200), html }
}

const json = async (res: Response) => (await res.json() as { data: any }).data

/** As a request reads them: a fresh flag cache, so nothing this test read earlier is reused. */
const fresh = <T>(fn: () => Promise<T>): Promise<T> => Feature.runWithFeatureCache(fn)

describe('admin: feature flags (#127)', () => {
  let staff: { id: number }
  let customer: { id: number }
  let ours: { teamId: number, headers: Record<string, string> }
  let theirs: { teamId: number, headers: Record<string, string> }
  let probe: { plaintext: string, hint: string }
  let freeBefore: Record<string, number | null> = {}

  async function team(name: string): Promise<{ teamId: number, headers: Record<string, string> }> {
    const { teamId, projectId } = await testProject(name)
    const created = await createApiKey({ owner: { type: 'Project', id: projectId }, name: `${name} key`, kind: 'secret', scopes: ['geocode'] })
    return { teamId, headers: { 'X-MapsHQ-Key': created.plaintext } }
  }

  const search = (headers: Record<string, string>) => http.get('/v1/search', { query: { q: 'pennsylvania' }, headers })

  beforeAll(async () => {
    await freshBillingState('admin-flags-sample')
    freeBefore = { ...plan('free').limits }
    Object.assign(plan('free').limits, { requests: 2 })
    invalidateEntitlements()
    Feature.define(TEST_FLAG, false, { description: 'A flag this test rolls out.' })

    staff = await person('flags@mapshq.org')
    customer = await person('rae@other.test')
    ours = await team('Our Own App')
    theirs = await team('Other Customer')

    const { projectId } = await testProject('Our Own App')
    const internal = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'statushq probe', kind: 'secret', scopes: ['geocode', 'internal'] })
    probe = { plaintext: internal.plaintext, hint: internal.key.hint }
  }, 60_000)

  beforeEach(() => {
    resetThrottle()
    clearUsageCache()
  })

  afterAll(async () => {
    Object.assign(plan('free').limits, freeBefore)
    invalidateEntitlements()
    await Feature.purge([TEST_FLAG, 'internal-account'])
    await flushUsage()
  })

  it('refuses everyone but verified staff', async () => {
    expect((await http.get('/api/admin/flags')).status).toBe(401)
    expect((await actingAs(customer).get('/api/admin/flags')).status).toBe(403)
    expect((await actingAs(staff).get('/api/admin/flags')).status).toBe(200)
    expect((await actingAs(customer).post(`/api/admin/flags/internal-account/teams/${theirs.teamId}`, { value: 'on', reason: 'Let me in' })).status).toBe(403)
    expect((await actingAs(customer).post(`/api/admin/flags/${TEST_FLAG}/rollout`, { percentage: 100, reason: 'Let me in' })).status).toBe(403)
  })

  it('lists every flag defined in app/Features, with whether it takes a rollout', async () => {
    const { flags } = await json(await actingAs(staff).get('/api/admin/flags'))
    expect(flags).toContainEqual(expect.objectContaining({ name: 'internal-account', rollout: false, running: null, decisions: [], description: expect.stringContaining('our own apps') }))
    expect(flags).toContainEqual(expect.objectContaining({ name: TEST_FLAG, rollout: true, description: 'A flag this test rolls out.' }))
  })

  it('makes one team internal: uncapped and never invoiced, still metered, and no other team', async () => {
    // Both teams stop at the Free cap of 2 requests.
    for (const t of [ours, theirs]) {
      let status = 200
      for (let i = 0; i < 6 && status !== 429; i++)
        status = (await search(t.headers)).status
      expect(status).toBe(429)
    }

    const path = `/api/admin/flags/internal-account/teams/${ours.teamId}`
    expect((await actingAs(staff).post(path, { value: 'on' })).status).toBe(422)
    expect((await actingAs(staff).post(path, { value: 'maybe', reason: 'Dogfooding, #113' })).status).toBe(422)
    expect((await actingAs(staff).post(`/api/admin/flags/internal-account/teams/999999`, { value: 'on', reason: 'Dogfooding, #113' })).status).toBe(404)
    expect((await actingAs(staff).post(`/api/admin/flags/no-such-flag/teams/${ours.teamId}`, { value: 'on', reason: 'Dogfooding, #113' })).status).toBe(404)

    const res = await actingAs(staff).post(path, { value: 'on', reason: 'Dogfooding, #113' })
    expect(res.status).toBe(201)
    expect(await json(res)).toMatchObject({ team: { id: ours.teamId }, value: true, expiresAt: null })

    const granted = await fresh(() => entitlementsFor(ours.teamId))
    expect(granted).toMatchObject({ internal: true, overage: false, allowance: { sessions: null, requests: null } })
    expect(await fresh(() => entitlementsFor(theirs.teamId))).toMatchObject({ internal: false, allowance: { requests: 2 } })

    // Our team is served past the cap; the other is still refused.
    for (let i = 0; i < 3; i++)
      expect((await search(ours.headers)).status).toBe(200)
    expect((await search(theirs.headers)).status).toBe(429)

    // Still metered: what it used counts, against no limit.
    clearUsageCache()
    const requests = (await fresh(() => usageReport(ours.teamId))).meters.find(m => m.meter === 'requests')!
    expect(requests.limit).toBeNull()
    expect(requests.used).toBeGreaterThanOrEqual(5)

    const account = await json(await actingAs(staff).get(`/api/admin/customers/${ours.teamId}`))
    expect(account.internal).toBe(true)
    expect(account.flags).toContainEqual(expect.objectContaining({ name: 'internal-account', value: true, source: 'decision', expiresAt: null }))
    expect(account.support).toContainEqual(expect.objectContaining({ type: 'support.flag_decided', reason: 'Dogfooding, #113', description: expect.stringContaining('internal-account on for Our Own App Team') }))
    const other = await json(await actingAs(staff).get(`/api/admin/customers/${theirs.teamId}`))
    expect(other.internal).toBe(false)
    expect(other.flags).toContainEqual(expect.objectContaining({ name: 'internal-account', value: false, source: 'default' }))

    const { flags } = await json(await actingAs(staff).get('/api/admin/flags'))
    expect(flags.find((f: any) => f.name === 'internal-account').decisions).toEqual([
      { team: { id: ours.teamId, name: 'Our Own App Team' }, scopeKey: `model:Team:${ours.teamId}`, value: true, expiresAt: null },
    ])
  })

  it('refuses a rollout of a flag decided account by account', async () => {
    const res = await actingAs(staff).post('/api/admin/flags/internal-account/rollout', { percentage: 10, reason: 'Try it' })
    expect(res.status).toBe(422)
    expect(await Feature.rolloutOf('internal-account')).toBeNull()
  })

  it('ends a decision on its date, and resets one to the default', async () => {
    const expiresAt = new Date(Date.now() + 2 * 86_400_000).toISOString()
    expect((await actingAs(staff).post(`/api/admin/flags/internal-account/teams/${theirs.teamId}`, { value: 'on', expires_at: new Date(Date.now() + 400 * 86_400_000).toISOString(), reason: 'Pilot' })).status).toBe(422)
    expect((await actingAs(staff).post(`/api/admin/flags/internal-account/teams/${theirs.teamId}`, { value: 'on', expires_at: new Date(Date.now() - 1000).toISOString(), reason: 'Pilot' })).status).toBe(422)
    const res = await actingAs(staff).post(`/api/admin/flags/internal-account/teams/${theirs.teamId}`, { value: 'on', expires_at: expiresAt, reason: 'Two-day pilot' })
    expect(res.status).toBe(201)
    expect((await fresh(() => entitlementsFor(theirs.teamId))).internal).toBe(true)

    // The date passes: the stored decision now ends in the past.
    const row = await db.selectFrom('feature_flags').select(['value']).where('name', '=', 'internal-account').where('scope', '=', `model:Team:${theirs.teamId}`).executeTakeFirst() as { value: string }
    const stored = JSON.parse(row.value) as { $feature: { value: boolean, expiresAt: string } }
    expect(stored.$feature).toEqual({ value: true, expiresAt })
    stored.$feature.expiresAt = new Date(Date.now() - 1000).toISOString()
    await db.updateTable('feature_flags').set({ value: JSON.stringify(stored) } as never).where('name', '=', 'internal-account').where('scope', '=', `model:Team:${theirs.teamId}`).execute()
    clearUsageCache()
    expect((await fresh(() => entitlementsFor(theirs.teamId))).internal).toBe(false)
    expect((await search(theirs.headers)).status).toBe(429)
    expect(await Feature.for(teamScope(theirs.teamId)).assignment('internal-account')).toBeNull()

    // Reset: the decision for our team goes, and the cap is back.
    expect((await actingAs(staff).post(`/api/admin/flags/internal-account/teams/${theirs.teamId}/reset`, { reason: 'Nothing to reset' })).status).toBe(409)
    expect((await actingAs(staff).post(`/api/admin/flags/internal-account/teams/${ours.teamId}/reset`, {})).status).toBe(422)
    expect((await actingAs(staff).post(`/api/admin/flags/internal-account/teams/${ours.teamId}/reset`, { reason: 'Moved to a paid plan' })).status).toBe(200)
    expect((await fresh(() => entitlementsFor(ours.teamId))).internal).toBe(false)
    expect((await search(ours.headers)).status).toBe(429)
  })

  it('rolls a flag out to a share of accounts, below any decision, and stops it', async () => {
    const value = async (teamId: number) => (await json(await actingAs(staff).get(`/api/admin/customers/${teamId}`))).flags.find((f: any) => f.name === TEST_FLAG)

    const rollout = `/api/admin/flags/${TEST_FLAG}/rollout`
    expect((await actingAs(staff).post(rollout, { percentage: 100 })).status).toBe(422)
    for (const percentage of [-1, 101, 'lots', ''])
      expect((await actingAs(staff).post(rollout, { percentage, reason: 'Gradual launch' })).status).toBe(422)
    expect((await actingAs(staff).post('/api/admin/flags/no-such-flag/rollout', { percentage: 5, reason: 'Gradual launch' })).status).toBe(404)

    const res = await actingAs(staff).post(rollout, { percentage: 100, reason: 'Gradual launch, step 4' })
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ percentage: 100, expiresAt: null })
    expect(await value(ours.teamId)).toMatchObject({ value: true, source: 'default' })
    expect(await value(theirs.teamId)).toMatchObject({ value: true, source: 'default' })

    // A decision for one account outranks the rollout.
    expect((await actingAs(staff).post(`/api/admin/flags/${TEST_FLAG}/teams/${theirs.teamId}`, { value: 'off', reason: 'Asked to stay on the old behaviour' })).status).toBe(201)
    expect(await value(theirs.teamId)).toMatchObject({ value: false, source: 'decision' })

    const { flags, history } = await json(await actingAs(staff).get('/api/admin/flags'))
    expect(flags.find((f: any) => f.name === TEST_FLAG).running).toEqual({ percentage: 100, value: true, expiresAt: null })
    expect(history.map((h: any) => h.type)).toEqual(expect.arrayContaining(['support.flag_rollout', 'support.flag_decided', 'support.flag_reset']))
    expect(history).toContainEqual(expect.objectContaining({ type: 'support.flag_rollout', reason: 'Gradual launch, step 4', description: `Rolled ${TEST_FLAG} out to 100% of accounts` }))

    expect((await actingAs(staff).post(`${rollout}/clear`, { reason: 'Rolled back: error rate up' })).status).toBe(200)
    expect((await actingAs(staff).post(`${rollout}/clear`, { reason: 'Again' })).status).toBe(409)
    expect(await value(ours.teamId)).toMatchObject({ value: false, source: 'default' })
    expect(await value(theirs.teamId)).toMatchObject({ value: false, source: 'decision' })
  })

  it('lists the keys whose traffic is never metered, by hint only', async () => {
    const { internalKeys } = await json(await actingAs(staff).get('/api/admin/flags'))
    expect(internalKeys).toEqual([expect.objectContaining({ name: 'statushq probe', hint: probe.hint, team: { id: ours.teamId, name: 'Our Own App Team' } })])
    const body = await (await actingAs(staff).get('/api/admin/flags')).text()
    expect(body.includes(probe.plaintext)).toBe(false)
  })

  it('renders the flags page and the account page\'s flags behind the staff gate', async () => {
    expect(await Bun.file(resolve('resources/views/admin/flags.stx')).text()).toContain(`definePageMeta({ middleware: ['auth', 'can:access-admin'] })`)

    // Make our team internal again for the badge.
    expect((await actingAs(staff).post(`/api/admin/flags/internal-account/teams/${ours.teamId}`, { value: 'on', reason: 'Dogfooding, #113' })).status).toBe(201)

    const { status, html } = await page('admin/flags.stx')
    expect(status).toBe(200)
    expect(html).toContain('data-flag="internal-account" data-rollout="no"')
    expect(html).toContain(`data-flag="${TEST_FLAG}" data-rollout="yes"`)
    expect(html).toContain(`data-scope="model:Team:${ours.teamId}"`)
    expect(html).toContain(probe.hint)
    expect(html.includes(probe.plaintext)).toBe(false)
    expect(html).toContain('data-type="support.flag_rollout_cleared"')

    const account = await page('admin/customers/[id].stx', { params: { id: String(ours.teamId) } })
    expect(account.html).toContain('data-admin="internal"')
    expect(account.html).toContain('data-flag="internal-account" data-value="on" data-source="decision"')
    expect(account.html).toContain(`data-action="/api/admin/flags/internal-account/teams/${ours.teamId}/reset"`)
  })
})
