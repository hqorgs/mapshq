import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { isPeriod } from '@stacksjs/hq'
import { parseUsageHeader } from '@stacksjs/hq/meter'
import { invalidateEntitlements } from '@stacksjs/payments'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { actingAs, http } from '@stacksjs/testing'
import { flushUsage } from '../../../app/Billing/meter'
import { clearUsageCache, hqMeterReadings, usageReport } from '../../../app/Billing/usage'
import Project from '../../../app/Models/Project'
import { freshBillingState } from '../../fixtures/billing'
import { testProject } from '../../fixtures/keys'

/**
 * `GET /v1/usage` and `X-HQ-Usage` (#83): the team's monthly counters per
 * billing meter in the HQ usage shape, a daily series that sums to them,
 * the unwritten buffer included, and the same numbers wherever they are read.
 */

type Plan = { key: string, limits: Record<string, number | null> }
const plan = (key: string): Plan => (config.saas as unknown as { plans: Plan[] }).plans.find(p => p.key === key)!
const STATES = ['ok', 'warn', 'over', 'sampled']

let seq = 0

async function team(): Promise<{ teamId: number, projectId: number, uuid: string, geocode: Record<string, string>, read: Record<string, string>, keyUuid: string }> {
  seq += 1
  const { teamId, projectId } = await testProject(`Usage ${seq}`)
  const project = await Project.find(projectId)
  const geocode = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'usage geocode', kind: 'secret', scopes: ['geocode'] })
  const read = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'usage read', kind: 'secret', scopes: ['usage:read'] })
  return {
    teamId,
    projectId,
    uuid: String(project!.uuid),
    geocode: { 'X-MapsHQ-Key': geocode.plaintext },
    read: { 'X-MapsHQ-Key': read.plaintext },
    keyUuid: String(geocode.key.uuid),
  }
}

describe('usage endpoint (#83)', () => {
  let freeBefore: Record<string, number | null> = {}

  beforeAll(async () => {
    await freshBillingState('usage-sample')
    freeBefore = { ...plan('free').limits }
    Object.assign(plan('free').limits, { sessions: 100, requests: 10 })
    invalidateEntitlements()
  }, 60_000)

  beforeEach(() => {
    resetThrottle()
    clearUsageCache()
  })

  afterAll(async () => {
    Object.assign(plan('free').limits, freeBefore)
    invalidateEntitlements()
    await flushUsage()
  })

  it('reports each billing meter in the HQ usage shape, unwritten units included', async () => {
    const t = await team()
    for (let i = 0; i < 8; i++)
      expect((await http.get('/v1/search', { query: { q: 'pennsylvania' }, headers: t.geocode })).status).toBe(200)
    expect((await http.get('/v1/suggest', { query: { q: 'pennsy', session_token: crypto.randomUUID() }, headers: t.geocode })).status).toBe(200)

    // Nothing is written yet; the report still counts it.
    const res = await http.get('/v1/usage', { headers: t.read })
    expect(res.status).toBe(200)
    const body = await res.json() as { plan: string, status: string, period: { key: string, start: string, end: string }, meters: Array<Record<string, unknown>> }
    expect(body.plan).toBe('free')
    expect(isPeriod(body.period.key)).toBe(true)
    expect(Date.parse(body.period.end)).toBeGreaterThan(Date.parse(body.period.start))
    const byMeter = Object.fromEntries(body.meters.map(m => [m.meter, m]))
    expect(byMeter.requests).toMatchObject({ used: 8, limit: 10, state: 'warn', overage: 0, projectedOverage: null, upgradeUrl: config.mapshq.quota.upgradeUrl })
    expect(byMeter.sessions).toMatchObject({ used: 1, limit: 100, state: 'ok' })
    // Free leaves permanent geocoding out: 0 used of 0 is not an allowance used up.
    expect(byMeter.geocode_permanent).toMatchObject({ used: 0, limit: 0, state: 'ok' })
    for (const meter of body.meters) {
      // The HQ contract's usage row, plus MapsHQ's overage fields.
      expect(Object.keys(meter).sort()).toEqual(['limit', 'meter', 'overage', 'period', 'projected', 'projectedOverage', 'state', 'upgradeUrl', 'used'])
      expect(STATES).toContain(meter.state as string)
      expect(Number.isInteger(meter.used)).toBe(true)
      expect(() => new URL(String(meter.upgradeUrl))).not.toThrow()
    }
  })

  it('adds a daily series that sums to the monthly counters, narrowed by project or key', async () => {
    const t = await team()
    const second = await Project.create({ team_id: t.teamId, name: `Usage second ${seq}`, slug: `usage-second-${seq}` })
    const other = await createApiKey({ owner: { type: 'Project', id: Number(second.id) }, name: 'other', kind: 'secret', scopes: ['geocode'] })
    for (let i = 0; i < 3; i++)
      await http.get('/v1/reverse', { query: { lat: '38.9', lng: '-77.04' }, headers: t.geocode })
    for (let i = 0; i < 2; i++)
      await http.get('/v1/search', { query: { q: 'pennsylvania' }, headers: { 'X-MapsHQ-Key': other.plaintext } })
    // Some written, some still buffered: the series adds both.
    await flushUsage()
    await http.get('/v1/search', { query: { q: 'pennsylvania' }, headers: t.geocode })

    const today = new Date().toISOString().slice(0, 10)
    const all = await (await http.get('/v1/usage', { query: { daily: '1' }, headers: t.read })).json() as { meters: Array<{ meter: string, used: number }>, daily: Array<{ day: string, meter: string, count: number }> }
    expect(all.daily).toEqual([
      { day: today, meter: 'geocode_requests', count: 3, playground: 0 },
      { day: today, meter: 'reverse_requests', count: 3, playground: 0 },
    ])
    expect(all.daily.reduce((sum, row) => sum + row.count, 0)).toBe(all.meters.find(m => m.meter === 'requests')!.used)

    const mine = await (await http.get('/v1/usage', { query: { daily: '1', project_id: t.uuid }, headers: t.read })).json() as { daily: unknown[], filters: unknown }
    expect(mine.daily).toEqual([{ day: today, meter: 'geocode_requests', count: 1, playground: 0 }, { day: today, meter: 'reverse_requests', count: 3, playground: 0 }])
    expect(mine.filters).toEqual({ project_id: t.uuid })
    const key = await (await http.get('/v1/usage', { query: { daily: '1', key_id: String(other.key.uuid) }, headers: t.read })).json() as { daily: unknown[] }
    expect(key.daily).toEqual([{ day: today, meter: 'geocode_requests', count: 2, playground: 0 }])
  })

  it('refuses filters outside the team, a key without usage:read, and a publishable key', async () => {
    const t = await team()
    const stranger = await team()
    const bad = await http.get('/v1/usage', { query: { daily: '1', project_id: stranger.uuid }, headers: t.read })
    expect(bad.status).toBe(400)
    expect(await bad.json()).toMatchObject({ code: 'invalid_parameter', param: 'project_id' })
    expect((await http.get('/v1/usage', { query: { daily: '1', key_id: stranger.keyUuid }, headers: t.read })).status).toBe(400)
    expect((await http.get('/v1/usage', { query: { project_id: t.uuid }, headers: t.read })).status).toBe(400)

    const geocodeOnly = await http.get('/v1/usage', { headers: t.geocode })
    expect(geocodeOnly.status).toBe(403)
    expect(await geocodeOnly.json()).toMatchObject({ code: 'scope_not_allowed' })
    const publishable = await createApiKey({ owner: { type: 'Project', id: t.projectId }, name: 'browser', kind: 'publishable', scopes: ['geocode'], allowedOrigins: ['https://example.com'] })
    const browser = await http.get('/v1/usage', { headers: { 'X-MapsHQ-Key': publishable.plaintext, 'Origin': 'https://example.com' } })
    expect(browser.status).toBe(403)
  })

  it('answers the dashboard\'s GET /api/usage with the same report and filters as /v1/usage', async () => {
    const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
    const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
    const t = await team()
    const stranger = await team()
    const viewer = await User.create({ name: `Usage viewer ${seq}`, email: `usage-viewer-${seq}@usage.test`, password: 'correct horse battery staple' })
    await TeamMember.create({ team_id: t.teamId, user_id: viewer.id, role: 'viewer', status: 'active' })
    for (let i = 0; i < 2; i++)
      await http.get('/v1/reverse', { query: { lat: '38.9', lng: '-77.04' }, headers: t.geocode })
    await flushUsage()

    for (const query of [{ daily: '1' }, { daily: '1', project_id: t.uuid }, { daily: '1', key_id: t.keyUuid }]) {
      clearUsageCache()
      const dashboard = await actingAs(viewer).get(`/api/usage?${new URLSearchParams(query)}`)
      expect(dashboard.status).toBe(200)
      clearUsageCache()
      const keyed = await http.get('/v1/usage', { query, headers: t.read })
      expect(await dashboard.json()).toEqual(await keyed.json())
    }

    const outside = await actingAs(viewer).get(`/api/usage?daily=1&project_id=${stranger.uuid}`)
    expect(outside.status).toBe(422)
    expect(await outside.json()).toMatchObject({ errors: { project_id: [expect.any(String)] } })
    expect((await actingAs(viewer).get(`/api/usage?key_id=${t.keyUuid}`)).status).toBe(422)
    expect((await actingAs(viewer).get('/api/usage?daily=maybe')).status).toBe(422)
  })

  it('gives the endpoint, the header and the HQ readings the same numbers', async () => {
    const t = await team()
    let last: string | null = null
    for (let i = 0; i < 4; i++)
      last = (await http.get('/v1/search', { query: { q: 'pennsylvania' }, headers: t.geocode })).headers.get('X-HQ-Usage')
    const header = parseUsageHeader(last)!
    const endpoint = (await (await http.get('/v1/usage', { headers: t.read })).json() as { meters: Array<{ meter: string, used: number, limit: number | null }> }).meters
    const readings = await hqMeterReadings(t.teamId)
    const report = (await usageReport(t.teamId)).meters
    const requests = (rows: Array<{ meter: string, used: number, limit: number | null }>) => rows.find(r => r.meter === 'requests')!
    expect(header).toMatchObject({ meter: 'requests', used: 4, limit: 10 })
    expect(requests(endpoint)).toMatchObject({ used: 4, limit: 10 })
    expect(requests(readings)).toMatchObject({ used: 4, limit: 10 })
    expect(requests(report)).toMatchObject({ used: 4, limit: 10 })
  })

  it('projects a paid plan\'s overage to the end of the month', async () => {
    const t = await team()
    const pro = plan('pro')
    const before = pro.limits.requests
    try {
      pro.limits.requests = 1
      await (await import('@stacksjs/database')).db.insertInto('subscriptions').values({
        type: 'default', plan: 'mapshq_pro_monthly', provider_id: `sub_usage_${t.teamId}`, provider_status: 'active', unit_price: 0, provider_type: 'stripe', owner_type: 'team', owner_id: String(t.teamId),
      } as never).execute()
      invalidateEntitlements()
      for (let i = 0; i < 3; i++)
        await http.get('/v1/search', { query: { q: 'pennsylvania' }, headers: t.geocode })
      const requests = (await usageReport(t.teamId)).meters.find(m => m.meter === 'requests')!
      expect(requests).toMatchObject({ used: 3, limit: 1, state: 'over', overage: 2 })
      expect(requests.projected).toBeGreaterThanOrEqual(3)
      expect(requests.projectedOverage).toBe(requests.projected - 1)
    }
    finally {
      pro.limits.requests = before
      invalidateEntitlements()
    }
  })

  it('gives the daily series the days asked for, whatever month they are in (#133)', async () => {
    const t = await team()
    const at = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10)
    for (const ago of [0, 40, 41]) {
      await db.insertInto('usage_daily').values({ team_id: t.teamId, project_id: t.projectId, api_key_id: 900_000 + seq, meter: 'geocode_requests', day: at(ago), source: 'api', count: ago + 1 } as never).execute()
    }
    const read = async (query: Record<string, string>) => await http.get('/v1/usage', { query, headers: t.read })
    const body = await (await read({ daily: '1', from: at(40), to: at(0) })).json() as { range: unknown, daily: Array<{ day: string, count: number }>, period: { key: string } }
    expect(body.range).toEqual({ from: at(40), to: at(0) })
    expect(body.daily.map(r => [r.day, r.count])).toEqual([[at(40), 41], [at(0), 1]])
    expect(body.period.key).toBe(at(0).slice(0, 7))
    // The same team without a range reads its own answer, not the cached one.
    const month = await (await read({ daily: '1' })).json() as { range?: unknown, daily: unknown[] }
    expect(month.range).toBeUndefined()
    expect(month.daily).toHaveLength(1)

    for (const [query, param] of [[{ from: at(3) }, 'from'], [{ daily: '1', period: 'previous', from: at(3) }, 'period'], [{ daily: '1', from: 'soon' }, 'from'], [{ daily: '1', from: at(100), to: at(0) }, 'to']] as Array<[Record<string, string>, string]>) {
      const refused = await read(query)
      expect(refused.status).toBe(400)
      expect((await refused.json() as { param: string }).param).toBe(param)
    }
  })
})
