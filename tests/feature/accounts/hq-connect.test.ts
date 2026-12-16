import { beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { db, getDatabaseDialect } from '@stacksjs/database'
import { sqlConnectCodeStore } from '@stacksjs/hq/service'
import { hqServiceContract } from '@stacksjs/hq/testing'
import { invalidateEntitlements } from '@stacksjs/payments'
import { resetRateLimiters } from '@stacksjs/router'
import { actingAs, featureTest, http } from '@stacksjs/testing'
import { hqMeterReadings } from '../../../app/Billing/usage'
import { createMapshqAdapter } from '../../../app/Hq/adapter'
import { sqlProjectStore } from '../../../app/Hq/service'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import Project from '../../../app/Models/Project'
import { legacyProjectSlug, projectSlug } from '../../../app/Support/projects'
import { freshBillingState } from '../../fixtures/billing'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * MapsHQ as an HQ service (#109, #110): `buddy hq:connect mapshq` in another
 * Stacks app gets a project in the approving member's team and two keys - a
 * secret key that geocodes and a `usage:read` key - through the package's
 * connect protocol. The contract suite runs against the real, database-backed
 * project store and code table; the rest drives the routes.
 */

let seq = 0
async function teamWith(roles: string[], { terms = true } = {}): Promise<{ id: number, name: string, people: Record<string, any> }> {
  seq += 1
  const name = `Connect Co ${seq}`
  const team = await Team.create({ name })
  const people: Record<string, any> = {}
  for (const role of roles) {
    people[role] = await User.create({ name: `${role} ${seq}`, email: `${role}${seq}@connect.test`, password: 'correct horse battery staple' })
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(people[role].id)).execute()
    await TeamMember.create({ team_id: team.id, user_id: people[role].id, role, status: 'active' })
  }
  if (terms)
    await recordTermsAcceptance(team.id, currentTermsVersion())
  invalidateEntitlements({ type: 'team', id: team.id })
  return { id: Number(team.id), name, people }
}

beforeAll(async () => {
  await freshBillingState('hq-connect-sample')
}, 60_000)

hqServiceContract('mapshq', async () => {
  const team = await teamWith(['owner'])
  return {
    adapter: createMapshqAdapter({
      projects: sqlProjectStore,
      codes: sqlConnectCodeStore(db, { dialect: getDatabaseDialect() as 'sqlite' | 'mysql' | 'postgres' }),
      origin: () => 'https://mapshq.test',
      usage: teamId => hqMeterReadings(teamId),
    }),
    user: { id: Number(team.people.owner.id), teamId: team.id },
  }
})

/** Start a connect as a CLI does: the code, the approve URL and the confirmation code. */
async function start(app: string): Promise<{ code: string, approveUrl: string, confirmCode: string }> {
  const response = await http.post('/api/cli/connect', { body: JSON.stringify({ app }), headers: { 'Content-Type': 'application/json' } })
  expect(response.status).toBe(201)
  return await response.json() as { code: string, approveUrl: string, confirmCode: string }
}

const poll = async (code: string) => await (await http.get(`/api/cli/connect/${code}`)).json() as Record<string, any>

describe('hq:connect mapshq routes (#109, #110)', () => {
  let acme: Awaited<ReturnType<typeof teamWith>>

  beforeEach(async () => {
    // Each test starts several connects from one address; the limit is tested on its own below.
    resetRateLimiters()
    acme = await teamWith(['owner', 'member', 'viewer', 'billing'])
  })

  it('limits how many connects one address may start a minute', async () => {
    for (let i = 0; i < 10; i++)
      await start(`Burst ${i}`)
    const over = await http.post('/api/cli/connect', { body: JSON.stringify({ app: 'Burst 10' }), headers: { 'Content-Type': 'application/json' } })
    expect(over.status).toBe(429)
  })

  it('creates a project in the member\'s team and hands the CLI two working keys, once', async () => {
    const { code, approveUrl, confirmCode } = await start('Storefront')
    expect(approveUrl).toContain(`/cli/connect?code=${encodeURIComponent(code)}`)
    expect(approveUrl).not.toContain(confirmCode)
    expect(await poll(code)).toEqual({ status: 'pending' })

    const described = await (await actingAs(acme.people.member).get(`/api/cli/connect/${code}/describe`)).json() as Record<string, any>
    expect(described.app).toBe('Storefront')
    expect(described.teams).toEqual([{ id: acme.id, name: acme.name, current: true, project: null }])

    const approved = await actingAs(acme.people.member).post(`/api/cli/connect/${code}/approve`, { confirm: confirmCode, team: acme.id })
    expect(approved.status).toBe(200)
    const grant = await poll(code)
    expect(grant).toMatchObject({ status: 'approved', project: { name: 'Storefront' } })
    expect(grant.ingestKey).toMatch(/^mapshq_sk_/)
    expect(grant.readKey).toMatch(/^mapshq_sk_/)
    // Collected once: a second poll has no keys.
    expect((await poll(code)).ingestKey).toBeUndefined()

    const project = await Project.where('uuid', grant.project.id).first()
    expect(Number(project!.team_id)).toBe(acme.id)

    // The ingest key geocodes; the read key reads usage and nothing else.
    expect((await http.get('/v1/suggest?q=rue%20de&countries=fr', { headers: { 'X-MapsHQ-Key': grant.ingestKey } })).status).toBe(200)
    expect((await http.get('/v1/suggest?q=rue%20de&countries=fr', { headers: { 'X-MapsHQ-Key': grant.readKey } })).status).toBe(403)
    const usage = await http.get('/api/v1/usage', { headers: { Authorization: `Bearer ${grant.readKey}` } })
    expect(usage.status).toBe(200)
    const meters = await usage.json() as Array<Record<string, any>>
    // The billing meters of the plan (permanent geocoding counted apart, #144) and the tiles served.
    expect(meters.map(m => m.meter).sort()).toEqual(['geocode_permanent', 'requests', 'sessions', 'tiles'])
    expect(meters.find(m => m.meter === 'tiles')).toMatchObject({ used: 0, limit: null })
    expect((await http.get('/api/v1/usage', { headers: { Authorization: `Bearer ${grant.ingestKey}` } })).status).toBe(401)

    // Both keys are in the team's audit log, without their values.
    const audit = await db.selectFrom('activities').select(['type', 'properties']).where('team_id', '=', acme.id).where('type', '=', 'api_key.created').execute() as Array<{ properties: string }>
    expect(audit).toHaveLength(2)
    expect(audit.every(a => a.properties.includes('hq_connect'))).toBe(true)
    expect(JSON.stringify(audit)).not.toContain(grant.ingestKey)
  })

  it('reuses the team\'s project when the same app connects again', async () => {
    const first = await start('Reuse App')
    await actingAs(acme.people.owner).post(`/api/cli/connect/${first.code}/approve`, { confirm: first.confirmCode })
    const projectId = (await poll(first.code)).project.id

    const second = await start('Reuse App')
    const described = await (await actingAs(acme.people.owner).get(`/api/cli/connect/${second.code}/describe`)).json() as Record<string, any>
    expect(described.teams[0].project).toEqual({ id: projectId, name: 'Reuse App', archived: false })
    await actingAs(acme.people.owner).post(`/api/cli/connect/${second.code}/approve`, { confirm: second.confirmCode })
    expect((await poll(second.code)).project.id).toBe(projectId)
    expect(await Project.where('team_id', acme.id).where('slug', 'reuse-app').count()).toBe(1)
  })

  it('gives a new project a slug of letters, digits and hyphens, and still finds one stored under the old slug', async () => {
    const created = await sqlProjectStore.create(acme.id, 'Shop (EU): v2!')
    const row = await Project.where('team_id', acme.id).where('name', 'Shop (EU): v2!').first() as { slug: string } | null
    expect(row?.slug).toBe('shop-eu-v2')
    expect((await sqlProjectStore.findByName(acme.id, 'Shop (EU): v2!'))?.id).toBe(created.id)

    // As it was stored before slugs were strict: punctuation kept.
    const legacy = legacyProjectSlug('Docs: v1!')
    expect(legacy).not.toBe(projectSlug('Docs: v1!'))
    await Project.create({ team_id: acme.id, name: 'Docs: v1!', slug: legacy })
    const found = await sqlProjectStore.findByName(acme.id, 'Docs: v1!')
    expect(found?.name).toBe('Docs: v1!')
    expect(await Project.where('team_id', acme.id).where('name', 'Docs: v1!').count()).toBe(1)
  })

  it('refuses a wrong confirmation code, a second approval and an expired request', async () => {
    const { code, confirmCode } = await start('Careful App')
    const wrong = await actingAs(acme.people.owner).post(`/api/cli/connect/${code}/approve`, { confirm: 'ZZZ-ZZZ' })
    expect(wrong.status).toBe(422)
    expect(await poll(code)).toEqual({ status: 'pending' })
    expect((await actingAs(acme.people.owner).post(`/api/cli/connect/${code}/approve`, { confirm: confirmCode })).status).toBe(200)
    expect((await actingAs(acme.people.owner).post(`/api/cli/connect/${code}/approve`, { confirm: confirmCode })).status).toBe(409)

    const stale = await start('Stale App')
    await db.updateTable('hq_connect_codes').set({ expires_at: Date.now() - 1000 } as never).where('app', '=', 'Stale App').execute()
    expect((await actingAs(acme.people.owner).get(`/api/cli/connect/${stale.code}/describe`)).status).toBe(404)
    expect((await actingAs(acme.people.owner).post(`/api/cli/connect/${stale.code}/approve`, { confirm: stale.confirmCode })).status).toBe(410)
  })

  it('stores only a hash of the code', async () => {
    const { code } = await start('Hashed App')
    const rows = await db.selectFrom('hq_connect_codes').selectAll().where('app', '=', 'Hashed App').execute() as Array<Record<string, unknown>>
    expect(rows).toHaveLength(1)
    expect(JSON.stringify(rows)).not.toContain(code)
  })

  it('lets owners, admins and members approve, not viewers or billing members, and only for their own teams', async () => {
    const { code, confirmCode } = await start('Guarded App')
    for (const role of ['viewer', 'billing']) {
      const described = await (await actingAs(acme.people[role]).get(`/api/cli/connect/${code}/describe`)).json() as Record<string, any>
      expect(described.teams).toEqual([])
      expect((await actingAs(acme.people[role]).post(`/api/cli/connect/${code}/approve`, { confirm: confirmCode })).status).toBe(403)
    }
    const other = await teamWith(['owner'])
    expect((await actingAs(other.people.owner).post(`/api/cli/connect/${code}/approve`, { confirm: confirmCode, team: acme.id })).status).toBe(404)
    expect((await featureTest().post(`/api/cli/connect/${code}/approve`, { confirm: confirmCode })).status).toBe(401)
    expect((await featureTest().get(`/api/cli/connect/${code}/describe`)).status).toBe(401)
    expect(await poll(code)).toEqual({ status: 'pending' })
  })

  it('connects to the team the member picks when they are in more than one', async () => {
    const second = await teamWith(['owner'])
    await TeamMember.create({ team_id: second.id, user_id: acme.people.member.id, role: 'admin', status: 'active' })
    const { code, confirmCode } = await start('Picked App')
    const described = await (await actingAs(acme.people.member).get(`/api/cli/connect/${code}/describe`)).json() as Record<string, any>
    expect(described.teams.map((t: any) => t.id).sort()).toEqual([acme.id, second.id].sort())
    expect((await actingAs(acme.people.member).post(`/api/cli/connect/${code}/approve`, { confirm: confirmCode, team: second.id })).status).toBe(200)
    const project = await Project.where('uuid', (await poll(code)).project.id).first()
    expect(Number(project!.team_id)).toBe(second.id)
  })

  it('needs the team to have accepted the terms, and refuses an archived project', async () => {
    const unsigned = await teamWith(['owner'], { terms: false })
    const first = await start('Unsigned App')
    const refused = await actingAs(unsigned.people.owner).post(`/api/cli/connect/${first.code}/approve`, { confirm: first.confirmCode })
    expect(refused.status).toBe(403)
    expect(((await refused.json()) as { error: string }).error).toContain('terms')

    const archived = await Project.create({ team_id: acme.id, name: 'Old App', slug: 'old-app', archivedAt: new Date().toISOString() } as never)
    expect(archived).toBeTruthy()
    const second = await start('Old App')
    const blocked = await actingAs(acme.people.owner).post(`/api/cli/connect/${second.code}/approve`, { confirm: second.confirmCode })
    expect(blocked.status).toBe(409)
    expect(((await blocked.json()) as { reason: string }).reason).toBe('project_archived')
    expect(await poll(second.code)).toEqual({ status: 'pending' })
  })
})
