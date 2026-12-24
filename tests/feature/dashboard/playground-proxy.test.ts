import type { DebugEntry } from '../../../resources/components/PlaygroundState'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { clearApiKeyCache, createApiKey, revokeApiKey, suspendApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { actingAs, http } from '@stacksjs/testing'
import { flushUsage } from '../../../app/Billing/meter'
import { clearUsageCache } from '../../../app/Billing/usage'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import Project from '../../../app/Models/Project'
import { describeRequest, emptyQuery, playgroundPath } from '../../../resources/components/PlaygroundState'
import { freshBillingState } from '../../fixtures/billing'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: Team } = await import('@stacksjs/defaults/app/Models/Team.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

/**
 * The playground's server side (#124): `/api/playground/*` runs the `/v1`
 * actions for a key of the member's team named by id, so the browser never
 * holds one. Requests are metered like `/v1` and labelled `playground`;
 * debug data comes back without the key holding the `debug` scope.
 */

type UsageRow = { meter: string, source: string, count: number, api_key_id: number }

async function person(name: string) {
  return User.create({ name, email: `${name.toLowerCase()}@playground-proxy.test`, password: 'correct horse battery staple' })
}

async function usageRows(keyId: number): Promise<UsageRow[]> {
  await flushUsage()
  return await db.selectFrom('usage_daily').select(['meter', 'source', 'count', 'api_key_id']).where('api_key_id', '=', keyId).execute() as UsageRow[]
}

describe('playground proxy (#124)', () => {
  let owner: { id: number }
  let member: { id: number }
  let viewer: { id: number }
  let outsider: { id: number }
  let project: string
  let projectId: number
  let otherProject: string
  let geocodeKey: { id: number, uuid: string }
  let verifyKey: { id: number, uuid: string }
  let otherKey: { uuid: string }

  /** The dashboard's own path for a suggest, as the page builds it. */
  const suggestPath = (q: string, key: string, inProject = project) => {
    const request = describeRequest({ ...emptyQuery('suggest'), q })
    return playgroundPath(request, { project: inProject, key })
  }

  beforeAll(async () => {
    await freshBillingState('playground-proxy')
    clearApiKeyCache()
    owner = await person('PlayOwner')
    member = await person('PlayMember')
    viewer = await person('PlayViewer')
    outsider = await person('PlayOutsider')

    const team = await Team.create({ name: 'Playground Co' })
    for (const [user, role] of [[owner, 'owner'], [member, 'member'], [viewer, 'viewer']] as const)
      await TeamMember.create({ team_id: team.id, user_id: user.id, role, status: 'active' })
    await recordTermsAcceptance(team.id, currentTermsVersion())
    const created = await Project.create({ team_id: team.id, name: 'Storefront', slug: 'storefront' })
    projectId = Number(created.id)
    project = String(created.uuid)

    const other = await Team.create({ name: 'Elsewhere Co' })
    await TeamMember.create({ team_id: other.id, user_id: outsider.id, role: 'owner', status: 'active' })
    await recordTermsAcceptance(other.id, currentTermsVersion())
    const elsewhere = await Project.create({ team_id: other.id, name: 'Elsewhere', slug: 'elsewhere' })
    otherProject = String(elsewhere.uuid)

    const owned = { type: 'Project', id: projectId }
    geocodeKey = (await createApiKey({ owner: owned, name: 'storefront geocode', kind: 'secret', scopes: ['geocode'] })).key as never
    verifyKey = (await createApiKey({ owner: owned, name: 'storefront verify', kind: 'secret', scopes: ['verify'] })).key as never
    otherKey = (await createApiKey({ owner: { type: 'Project', id: Number(elsewhere.id) }, name: 'elsewhere', kind: 'secret', scopes: ['geocode'] })).key as never
  }, 60_000)

  afterAll(() => clearApiKeyCache())
  // Each member has a small budget (`playground.perSecond`); tests start with it full.
  beforeEach(() => resetThrottle())

  it('limits each member, not the key: past the budget the member waits, other members do not', async () => {
    const budget = config.mapshq.playground.perSecond
    const statuses: number[] = []
    for (let i = 0; i <= budget; i++)
      statuses.push((await actingAs(member).get(suggestPath('pennsy', geocodeKey.uuid))).status)
    expect(statuses.slice(0, budget).every(s => s === 200)).toBe(true)
    expect(statuses[budget]).toBe(429)
    expect((await actingAs(owner).get(suggestPath('pennsy', geocodeKey.uuid))).status).toBe(200)
  })


  it('answers a member with the /v1 result, the debug breakdown and the playground header', async () => {
    const res = await actingAs(member).get(suggestPath('1600 pennsy', geocodeKey.uuid))
    expect(res.status).toBe(200)
    expect(res.headers.get('x-mapshq-playground')).toBe('1')
    expect(res.headers.get('cache-control')).toContain('no-store')
    const body = await res.json() as { results: unknown[], debug?: DebugEntry[] }
    expect(body.results.length).toBeGreaterThan(0)
    // The key has only `geocode`: the playground itself is what allows debug.
    expect(body.debug?.length).toBe(body.results.length)
    expect(body.debug![0]!.text.fields.length).toBeGreaterThan(0)
  })

  it('serves search, reverse and retrieve for the same key', async () => {
    const search = await actingAs(member).get(`/api/playground/search?q=pennsylvania&project=${project}&key=${geocodeKey.uuid}`)
    expect(search.status).toBe(200)
    const found = await search.json() as { results: Array<{ id: string }> }
    expect(found.results.length).toBeGreaterThan(0)

    const reverse = await actingAs(member).get(`/api/playground/reverse?lat=38.8977&lng=-77.0365&project=${project}&key=${geocodeKey.uuid}`)
    expect(reverse.status).toBe(200)

    const retrieve = await actingAs(member).get(`/api/playground/retrieve/${encodeURIComponent(found.results[0]!.id)}?project=${project}&key=${geocodeKey.uuid}`)
    expect(retrieve.status).toBe(200)
  })

  it('verifies with a key holding the verify scope, and refuses one without it', async () => {
    const address = { line: '1600 Pennsylvania Ave NW', city: 'Washington', postalCode: '20500', region: 'DC', country: 'US' }
    const ok = await actingAs(member).post(`/api/playground/verify?project=${project}&key=${verifyKey.uuid}`, address)
    expect(ok.status).toBe(200)

    const refused = await actingAs(member).post(`/api/playground/verify?project=${project}&key=${geocodeKey.uuid}`, address)
    expect(refused.status).toBe(403)
    expect((await refused.json() as { code: string }).code).toBe('scope_not_allowed')
  })

  it('counts every request against the key, labelled playground, and shows it apart in the daily usage', async () => {
    const before = (await usageRows(geocodeKey.id)).filter(r => r.meter === 'geocode_requests').reduce((n, r) => n + Number(r.count), 0)
    const res = await actingAs(member).get(`/api/playground/search?q=hauptstr&project=${project}&key=${geocodeKey.uuid}`)
    expect(res.status).toBe(200)

    const rows = await usageRows(geocodeKey.id)
    expect(rows.every(r => r.source === 'playground')).toBe(true)
    const after = rows.filter(r => r.meter === 'geocode_requests').reduce((n, r) => n + Number(r.count), 0)
    expect(after).toBe(before + 1)

    clearUsageCache()
    const report = await (await actingAs(owner).get('/api/usage?daily=1')).json() as { daily: Array<{ meter: string, count: number, playground: number }> }
    const geocode = report.daily.filter(r => r.meter === 'geocode_requests')
    expect(geocode.reduce((n, r) => n + r.playground, 0)).toBe(after)
    expect(geocode.reduce((n, r) => n + r.count, 0)).toBe(after)
  })

  it('keeps /v1 traffic labelled api, apart from the playground part', async () => {
    const { plaintext, key } = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'server', kind: 'secret', scopes: ['geocode'] })
    expect((await http.get('/v1/search', { query: { q: 'pennsylvania' }, headers: { 'X-MapsHQ-Key': plaintext } })).status).toBe(200)
    expect((await actingAs(member).get(`/api/playground/search?q=pennsylvania&project=${project}&key=${key.uuid}`)).status).toBe(200)
    const rows = await usageRows(key.id)
    expect(rows.map(r => [r.source, Number(r.count)]).sort()).toEqual([['api', 1], ['playground', 1]])
  })

  it('answers 404 for another team\'s project or key, and never runs it', async () => {
    expect((await actingAs(member).get(suggestPath('pennsy', otherKey.uuid, otherProject))).status).toBe(404)
    expect((await actingAs(member).get(suggestPath('pennsy', otherKey.uuid))).status).toBe(404)
    expect((await actingAs(outsider).get(suggestPath('pennsy', geocodeKey.uuid))).status).toBe(404)
  })

  it('refuses a request that names no key, without a 401 the page would read as signed out', async () => {
    const res = await actingAs(member).get('/api/playground/suggest?q=pennsy')
    expect(res.status).toBe(400)
    expect((await res.json() as { code: string }).code).toBe('invalid_parameter')
  })

  it('is for roles that may spend the team\'s allowance: not viewers', async () => {
    expect((await actingAs(viewer).get(suggestPath('pennsy', geocodeKey.uuid))).status).toBe(403)
    expect((await actingAs(owner).get(suggestPath('pennsy', geocodeKey.uuid))).status).toBe(200)
  })

  it('needs a signed-in member', async () => {
    expect((await http.get(suggestPath('pennsy', geocodeKey.uuid))).status).toBe(401)
  })

  it('refuses a suspended key, then a revoked one, and counts neither', async () => {
    const { key } = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'doomed', kind: 'secret', scopes: ['geocode'] })
    await suspendApiKey(key.id)
    const suspended = await actingAs(member).get(suggestPath('pennsy', key.uuid))
    expect(suspended.status).toBe(403)
    expect((await suspended.json() as { code: string }).code).toBe('key_suspended')

    await revokeApiKey(key.id)
    const revoked = await actingAs(member).get(suggestPath('pennsy', key.uuid))
    expect(revoked.status).toBe(409)
    expect((await revoked.json() as { code: string }).code).toBe('conflict')
    expect(await usageRows(key.id)).toEqual([])
  })

  it('does not bill a request the terms gate refuses after the key was chosen', async () => {
    const { key } = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'terms', kind: 'secret', scopes: ['geocode'] })
    const team = await Team.find((await Project.find(projectId))!.team_id)
    await db.updateTable('teams').set({ terms_version: null, terms_accepted_at: null } as never).where('id', '=', team.id).execute()
    try {
      const res = await actingAs(member).get(suggestPath('pennsy', key.uuid))
      expect(res.status).toBe(403)
      expect((await res.json() as { code: string }).code).toBe('terms_not_accepted')
      // A page request is redirected instead: a 303 is no served answer either.
      const page = await actingAs(member).withHeaders({ Accept: 'text/html' }).get(suggestPath('pennsy', key.uuid))
      expect(page.status).toBe(303)
      expect(await usageRows(key.id)).toEqual([])
    }
    finally {
      await recordTermsAcceptance(team.id, currentTermsVersion())
    }
  })

  // #135: a native map takes the tiles, their key and the layers, and never one of the team's keys.
  it('gives a member the native map\'s tiles, with the site\'s public key', async () => {
    const demo = config.mapshq.demo as { key: string }
    const before = demo.key
    try {
      demo.key = 'mapshq_pk_site'
      const res = await actingAs(member).get('/api/playground/map')
      expect(res.status).toBe(200)
      const map = await res.json() as { url: string, key: string, layers: Record<string, Array<Record<string, unknown>>> }
      expect(map).toMatchObject({ url: 'https://tiles.mapshq.org/tiles.json', key: 'mapshq_pk_site' })
      expect(Object.keys(map.layers).sort()).toEqual(['dark', 'light'])
      for (const layers of Object.values(map.layers)) {
        expect(layers.some(layer => layer['source-layer'] === 'water')).toBe(true)
        expect(layers.some(layer => 'source' in layer)).toBe(false)
      }
      expect(map.layers.dark).not.toEqual(map.layers.light)

      demo.key = ''
      const unset = await actingAs(member).get('/api/playground/map')
      expect(unset.status).toBe(503)
      expect((await unset.json() as { code: string }).code).toBe('unavailable')
    }
    finally {
      demo.key = before
    }
    expect((await http.get('/api/playground/map')).status).toBe(401)
  })
})
