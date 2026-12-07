import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { invalidateEntitlements } from '@stacksjs/payments'
import { actingAs, emailsTo, mailFake, restoreMail } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import Project from '../../../app/Models/Project'
import { rolesFor } from '../../../app/Support/team-permissions'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * Team members, roles and invitations (#84): what each role may do, from the
 * matrix in config/mapshq.ts, and the framework's team routes - invite within
 * the plan's seats, accept, change a role, remove - for the team's owners and
 * admins only. The model APIs no longer let a member change anyone's role.
 */

type Role = 'owner' | 'admin' | 'billing' | 'member' | 'viewer'

let team: { id: number }
const people = {} as Record<Role, { id: number }>
let project: { uuid: string }

async function user(name: string) {
  const created = await User.create({ name, email: `${name.toLowerCase()}@members.test`, password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(created.id)).execute()
  return created
}

/** Put the team on a plan: Business has 20 seats, Pro 5, Free 1. */
async function onPlan(plan: 'business' | 'pro' | 'free') {
  await db.deleteFrom('subscriptions').where('owner_id', '=', String(team.id)).execute()
  if (plan !== 'free') {
    await db.insertInto('subscriptions').values({
      type: 'default', plan: `mapshq_${plan}_monthly`, provider_id: `sub_members_${team.id}`, provider_status: 'active', unit_price: 0,
      provider_type: 'stripe', owner_type: 'team', owner_id: String(team.id), user_id: people.owner.id,
    } as never).execute()
  }
  invalidateEntitlements({ type: 'team', id: team.id })
}

const memberRow = async (userId: number) => await db.selectFrom('team_members').selectAll().where('team_id', '=', team.id).where('user_id', '=', userId).executeTakeFirst() as Record<string, any> | undefined

describe('team members, roles and invitations (#84)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    team = await Team.create({ name: 'Members Co' })
    for (const role of ['owner', 'admin', 'billing', 'member', 'viewer'] as Role[]) {
      people[role] = await user(role[0]!.toUpperCase() + role.slice(1))
      await TeamMember.create({ team_id: team.id, user_id: people[role].id, role, status: 'active' })
    }
    await recordTermsAcceptance(team.id, currentTermsVersion())
    await onPlan('business')
    project = await Project.create({ team_id: team.id, name: 'Checkout', slug: 'checkout' }) as unknown as { uuid: string }
  }, 60_000)

  beforeEach(() => mailFake())
  afterAll(() => restoreMail())

  it('keeps the framework\'s managers and the matrix\'s members.manage the same', () => {
    expect((config.auth as { teams?: { managers?: string[] } }).teams?.managers).toEqual([...rolesFor('members.manage')])
  })

  it('lets each role do what the matrix allows and nothing more', async () => {
    const can = async (role: Role) => ({
      listKeys: (await actingAs(people[role]).get(`/api/projects/${project.uuid}/keys`)).status,
      createKey: (await actingAs(people[role]).post(`/api/projects/${project.uuid}/keys`, { name: `${role} key`, kind: 'secret' })).status,
      createProject: (await actingAs(people[role]).post('/api/projects', { name: `${role} project` })).status,
      billing: (await actingAs(people[role]).get('/api/billing/invoices')).status,
      people: (await actingAs(people[role]).get(`/api/teams/${team.id}/people`)).status,
    })
    expect(await can('viewer')).toEqual({ listKeys: 200, createKey: 403, createProject: 403, billing: 403, people: 403 })
    expect(await can('billing')).toEqual({ listKeys: 403, createKey: 403, createProject: 403, billing: 200, people: 403 })
    expect(await can('member')).toEqual({ listKeys: 200, createKey: 201, createProject: 201, billing: 403, people: 403 })
    expect(await can('admin')).toEqual({ listKeys: 200, createKey: 201, createProject: 201, billing: 403, people: 200 })
    expect(await can('owner')).toEqual({ listKeys: 200, createKey: 201, createProject: 201, billing: 200, people: 200 })
  })

  it('lets only owners and admins accept the terms for the team', async () => {
    expect((await actingAs(people.member).post('/api/legal/terms/accept', { version: currentTermsVersion() })).status).toBe(403)
    expect((await actingAs(people.viewer).post('/api/legal/terms/accept', { version: currentTermsVersion() })).status).toBe(403)
  })

  it('no longer lets a member change roles or the team through the model API', async () => {
    const viewer = await memberRow(people.viewer.id)
    for (const [method, path, body] of [
      ['patch', `/api/team-members/${viewer!.id}`, { role: 'owner' }],
      ['post', '/api/team-members', { team_id: team.id, user_id: people.viewer.id, role: 'owner' }],
      ['delete', `/api/team-members/${(await memberRow(people.owner.id))!.id}`, {}],
    ] as const) {
      const status = (await (actingAs(people.viewer) as any)[method](path, body)).status
      expect([404, 405]).toContain(status)
    }
    // Renaming and deleting the team are the framework's team actions, for its managers and its owner.
    expect((await actingAs(people.viewer).patch(`/api/teams/${team.id}`, { name: 'Taken' })).status).toBe(403)
    expect((await actingAs(people.viewer).delete(`/api/teams/${team.id}`, {})).status).toBe(403)
    expect((await memberRow(people.viewer.id))!.role).toBe('viewer')
    expect((await memberRow(people.owner.id))!.role).toBe('owner')
    expect((await db.selectFrom('teams').select(['name']).where('id', '=', team.id).executeTakeFirst() as { name: string }).name).toBe('Members Co')
  })

  it('invites by email for owners and admins, and the invitee joins with the link', async () => {
    expect((await actingAs(people.member).post(`/api/teams/${team.id}/invitations`, { email: 'dana@members.test', role: 'member' })).status).toBe(403)
    const invited = await actingAs(people.admin).post(`/api/teams/${team.id}/invitations`, { email: 'dana@members.test', role: 'member' })
    expect(invited.status).toBeLessThan(300)
    const [mail] = emailsTo('dana@members.test')
    const token = /team-invitations?\/([\w-]+)/.exec(String((mail as any)?.html ?? (mail as any)?.text ?? JSON.stringify(mail)))?.[1]
    expect(token).toBeTruthy()

    const dana = await user('Dana')
    const accepted = await actingAs(dana).post(`/api/team-invitations/${token}/accept`)
    expect(accepted.status).toBeLessThan(300)
    expect((await memberRow(Number(dana.id)))).toMatchObject({ role: 'member', status: 'active' })
    // The link is single use.
    expect((await actingAs(dana).post(`/api/team-invitations/${token}/accept`)).status).toBeGreaterThanOrEqual(400)
  })

  it('refuses an invitation past the plan\'s seats, counting pending invitations', async () => {
    // Pro has 5 seats and the team has 6 members now.
    await onPlan('pro')
    const over = await actingAs(people.owner).post(`/api/teams/${team.id}/invitations`, { email: 'erin@members.test', role: 'viewer' })
    expect(over.status).toBe(402)
    expect(emailsTo('erin@members.test')).toHaveLength(0)
  })

  it('changes roles and removes members, but never the owner, and never grants owner', async () => {
    const viewer = (await memberRow(people.viewer.id))!
    expect((await actingAs(people.member).patch(`/api/teams/${team.id}/members/${viewer.id}`, { role: 'admin' })).status).toBe(403)
    expect((await actingAs(people.admin).patch(`/api/teams/${team.id}/members/${viewer.id}`, { role: 'owner' })).status).toBe(422)
    expect((await actingAs(people.admin).patch(`/api/teams/${team.id}/members/${viewer.id}`, { role: 'member' })).status).toBe(200)
    expect((await memberRow(people.viewer.id))!.role).toBe('member')

    const owner = (await memberRow(people.owner.id))!
    expect((await actingAs(people.admin).patch(`/api/teams/${team.id}/members/${owner.id}`, { role: 'viewer' })).status).toBe(409)
    expect((await actingAs(people.admin).delete(`/api/teams/${team.id}/members/${owner.id}`)).status).toBe(409)
    expect((await actingAs(people.admin).delete(`/api/teams/${team.id}/members/${viewer.id}`)).status).toBe(204)
    expect(await memberRow(people.viewer.id)).toBeUndefined()
  })

  it('keeps the last owner: they cannot leave, and someone outside the team cannot manage it', async () => {
    expect((await actingAs(people.owner).post(`/api/teams/${team.id}/leave`)).status).toBe(409)
    const outsider = await user('Outsider')
    expect((await actingAs(outsider).get(`/api/teams/${team.id}/people`)).status).toBe(404)
  })
})
