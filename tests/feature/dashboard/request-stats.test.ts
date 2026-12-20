import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { invalidateEntitlements } from '@stacksjs/payments'
import { actingAs, http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { flushUsage, resetUsageMeters } from '../../../app/Billing/meter'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import Project from '../../../app/Models/Project'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { clearProjectTeamCache } from '../../../app/Support/projects'
import { activateSampleRelease } from '../../fixtures/release'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * What the overview's error rate, median latency and status and country
 * tables read (#121): every answer a key's `/v1` request got, refusals
 * included, counted by status, the caller's `CF-IPCountry` and time to
 * answer, through `GET /api/usage/requests`.
 */

interface Stats {
  total: number
  edgeHits: number
  edgeHitRatio: number | null
  errors: number
  serverErrors: number
  errorRate: number | null
  medianMs: number | null
  medianOver: boolean
  byStatus: Array<{ status: number, count: number }>
  byCountry: Array<{ country: string, count: number, errors: number }>
  daily: Array<{ day: string, count: number, errors: number }>
  filters: Record<string, string>
}

describe('request stats for the overview (#121)', () => {
  let owner: { id: number }
  let teamId: number
  let key: string
  let keyUuid: string
  let otherKeyUuid: string
  let restoreRelease: () => Promise<void> = async () => {}
  const today = new Date().toISOString().slice(0, 10)

  // `null` asks with a limit the API refuses: a 400 that is counted like any answer.
  const search = (q: string | null, country?: string) => http.get('/v1/search', { query: q === null ? { q: 'Pennsylvania', limit: 'lots' } : { q }, headers: { 'X-MapsHQ-Key': key, ...(country ? { 'CF-IPCountry': country } : {}) } })
  const stats = async (query = '', as: { id: number } = owner) => {
    const res = await actingAs(as).get(`/api/usage/requests${query}`)
    return { status: res.status, body: await res.json() as Stats }
  }

  beforeAll(async () => {
    await refreshDatabase()
    resetUsageMeters()
    clearProjectTeamCache()
    const index = streetIndex()
    if (!(index instanceof MemoryStreetIndex))
      throw new Error('feature tests run on the memory engine')
    restoreRelease = await activateSampleRelease(index, 'request-stats-sample')

    const team = await Team.create({ name: 'Stats Co' })
    teamId = Number(team.id)
    await recordTermsAcceptance(teamId, currentTermsVersion())
    invalidateEntitlements({ type: 'team', id: teamId })
    owner = await User.create({ name: 'StatsOwner', email: 'owner@request-stats.test', password: 'correct horse battery staple' })
    await TeamMember.create({ team_id: teamId, user_id: owner.id, role: 'owner', status: 'active' })
    const project = await Project.create({ team_id: teamId, name: 'Stats App', slug: 'stats-app' })
    const made = await createApiKey({ owner: { type: 'Project', id: Number(project.id) }, name: 'Server', kind: 'secret', scopes: ['geocode'] })
    key = made.plaintext
    keyUuid = String(made.key.uuid)
    otherKeyUuid = String((await createApiKey({ owner: { type: 'Project', id: Number(project.id) }, name: 'Idle', kind: 'secret', scopes: ['geocode'] })).key.uuid)

    expect((await search('Pennsylvania Ave NW, Washington', 'US')).status).toBe(200)
    expect((await search('Pennsylvania Ave NW, Washington', 'us')).status).toBe(200)
    expect((await search('Pennsylvania Ave NW', 'DE')).status).toBe(200)
    expect((await search(null)).status).toBe(400)
    await flushUsage()
    // Still buffered: counted all the same.
    expect((await search('Pennsylvania Ave NW, Washington', 'US')).status).toBe(200)
  }, 60_000)

  afterAll(async () => {
    await restoreRelease()
  })

  it('counts every answer, refusals included, with the error rate and a median time', async () => {
    const { status, body } = await stats()
    expect(status).toBe(200)
    expect(body).toMatchObject({ total: 5, errors: 1, serverErrors: 0, errorRate: 0.2, medianOver: false })
    expect(body.medianMs).toBeGreaterThanOrEqual(0)
    expect(body.byStatus).toEqual([{ status: 200, count: 4 }, { status: 400, count: 1 }])
    expect(body.byCountry).toEqual([{ country: 'US', count: 3, errors: 0 }, { country: 'DE', count: 1, errors: 0 }, { country: 'XX', count: 1, errors: 1 }])
    expect(body.daily).toEqual([{ day: today, count: 5, errors: 1 }])
  })

  it('writes what it counted to request_stats, a row per key, endpoint, day, status, country and source', async () => {
    await flushUsage()
    const rows = await db.selectFrom('request_stats').selectAll().where('team_id', '=', teamId).execute() as Array<Record<string, any>>
    expect(rows.reduce((n, r) => n + Number(r.count), 0)).toBe(5)
    expect(rows.every(r => r.endpoint === 'geocode_requests' && r.source === 'api' && r.day === today)).toBe(true)
    expect(rows.find(r => r.country === 'US' && Number(r.status) === 200)!.count).toBe(3)
  })

  it('narrows by key and endpoint', async () => {
    expect((await stats(`?key_id=${keyUuid}`)).body.total).toBe(5)
    expect((await stats(`?key_id=${otherKeyUuid}`)).body).toMatchObject({ total: 0, errorRate: null, medianMs: null, byStatus: [] })
    expect((await stats('?endpoint=geocode_requests')).body.total).toBe(5)
    expect((await stats('?endpoint=reverse_requests')).body.total).toBe(0)
    expect((await stats(`?from=${today}&to=${today}`)).body.total).toBe(5)
    expect((await stats('?from=2020-01-01&to=2020-01-31')).body.total).toBe(0)
  })

  it('refuses a range it cannot read, and another team\'s key', async () => {
    for (const [query, param] of [
      ['?from=yesterday', 'from'],
      ['?to=2026-02-30', 'to'],
      [`?from=${today}&to=2020-01-01`, 'from'],
      ['?from=2026-01-01&to=2026-06-30', 'to'],
      ['?endpoint=tiles', 'endpoint'],
      ['?key_id=00000000-0000-4000-8000-000000000000', 'key_id'],
    ] as const) {
      const res = await actingAs(owner).get(`/api/usage/requests${query}`)
      expect(res.status).toBe(422)
      expect(Object.keys((await res.json() as { errors: Record<string, unknown> }).errors)).toEqual([param])
    }
  })

  it('lists every key of the team with the units it spent over the range', async () => {
    const keys = async (query = '') => {
      const res = await actingAs(owner).get(`/api/usage/keys${query}`)
      return { status: res.status, body: await res.json() as { from: string, to: string, data: Array<Record<string, any>> } }
    }
    const { status, body } = await keys()
    expect(status).toBe(200)
    expect(body.to).toBe(today)
    expect(body.data.map(k => k.name)).toEqual(['Server', 'Idle'])
    // Only the answered searches are billed; the refused one is not.
    expect(body.data[0]).toMatchObject({ key_id: keyUuid, kind: 'secret', revoked: false, project: 'Stats App', sessions: 0, requests: 4, total: 4 })
    expect(body.data[1]).toMatchObject({ key_id: otherKeyUuid, total: 0 })
    // Never any part of the key itself.
    expect(Object.keys(body.data[0]!).sort()).toEqual(['key_id', 'kind', 'name', 'project', 'project_id', 'requests', 'revoked', 'sessions', 'total'])

    expect((await keys('?endpoint=suggest_sessions')).body.data[0]).toMatchObject({ total: 0 })
    expect((await keys('?from=2020-01-01&to=2020-01-31')).body.data.every(k => k.total === 0)).toBe(true)
    const projectId = body.data[0]!.project_id
    expect((await keys(`?project_id=${projectId}`)).body.data).toHaveLength(2)

    for (const [query, param] of [[`?key_id=${keyUuid}`, 'key_id'], ['?project_id=00000000-0000-4000-8000-000000000000', 'project_id'], ['?from=2026-01-01&to=2026-06-30', 'to']] as const) {
      const res = await actingAs(owner).get(`/api/usage/keys${query}`)
      expect(res.status).toBe(422)
      expect(Object.keys((await res.json() as { errors: Record<string, unknown> }).errors)).toEqual([param])
    }
  })

  it('shows the stats to every member, like usage, and nobody else', async () => {
    const viewer = await User.create({ name: 'StatsViewer', email: 'viewer@request-stats.test', password: 'correct horse battery staple' })
    await TeamMember.create({ team_id: teamId, user_id: viewer.id, role: 'viewer', status: 'active' })
    expect((await stats('', viewer)).status).toBe(200)
    expect((await actingAs(viewer).get('/api/usage/keys')).status).toBe(200)
    const stranger = await User.create({ name: 'StatsStranger', email: 'stranger@request-stats.test', password: 'correct horse battery staple' })
    expect((await actingAs(stranger).get('/api/usage/requests')).status).toBeGreaterThanOrEqual(400)
    expect((await actingAs(stranger).get('/api/usage/keys')).status).toBeGreaterThanOrEqual(400)
  })

  // Last: it adds a request the tests above do not expect.
  it('counts the answers the edge gave, each replayed here, and their share of the successful ones (#62)', async () => {
    expect((await stats()).body).toMatchObject({ edgeHits: 0, edgeHitRatio: 0 })
    const replay = await http.get('/v1/search', { query: { q: 'Pennsylvania Ave NW, Washington' }, headers: { 'X-MapsHQ-Key': key, 'X-MapsHQ-Edge': 'replay', 'CF-IPCountry': 'US' } })
    expect(replay.status).toBe(204)
    const { body } = await stats()
    // Four answers from here, one from the edge; the refusal is neither.
    expect(body).toMatchObject({ total: 6, edgeHits: 1, edgeHitRatio: 0.2 })
  })
})
