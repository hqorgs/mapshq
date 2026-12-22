import { beforeAll, describe, expect, it } from 'bun:test'
import { actingAs, featureTest } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import Project from '../../../app/Models/Project'
import { teamHeaders } from '../../fixtures/team'

// Framework models, as shipped (#69 uses them unchanged).
const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: Team } = await import('@stacksjs/defaults/app/Models/Team.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

let alice: { id: number }
let bob: { id: number }
let aliceTeam: { id: number }

async function member(name: string, teamName: string) {
  const user = await User.create({ name, email: `${name.toLowerCase()}@example.test`, password: 'correct horse battery staple' })
  const team = await Team.create({ name: teamName })
  await TeamMember.create({ team_id: team.id, user_id: user.id, role: 'owner', status: 'active' })
  // Project routes sit behind `terms` (#87).
  await recordTermsAcceptance(team.id, currentTermsVersion())
  return { user, team }
}

describe('projects (#69)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    const a = await member('Alice', 'Alice Co')
    const b = await member('Bob', 'Bob Co')
    alice = a.user
    bob = b.user
    aliceTeam = a.team
  }, 60_000)

  it('creates a project in the requester\'s team with a unique slug', async () => {
    const first = await actingAs(alice).post('/api/projects', { name: 'Checkout Form' })
    expect(first.status).toBe(201)
    const second = await actingAs(alice).post('/api/projects', { name: 'Checkout Form' })
    const rows = await Project.where('team_id', aliceTeam.id).orderBy('id', 'asc').get()
    expect(rows.map((r: any) => r.slug)).toEqual(['checkout-form', 'checkout-form-2'])
    expect(second.status).toBe(201)
  })

  it('refuses a missing name', async () => {
    const res = await actingAs(alice).post('/api/projects', { name: '' })
    expect(res.status).toBe(422)
  })

  it('renames and archives, and an archived project cannot be changed', async () => {
    const project = await Project.where('team_id', aliceTeam.id).first()
    const renamed = await actingAs(alice).patch(`/api/projects/${project!.uuid}`, { name: 'Signup' })
    expect(renamed.status).toBe(200)
    expect((await Project.find(project!.id))?.slug).toBe('signup')
    expect((await actingAs(alice).post(`/api/projects/${project!.uuid}/archive`)).status).toBe(200)
    expect((await Project.find(project!.id))?.archivedAt).toBeTruthy()
    expect((await actingAs(alice).patch(`/api/projects/${project!.uuid}`, { name: 'Again' })).status).toBe(409)
  })

  it('records project changes in the activity feed with the acting user (#85)', async () => {
    const { db } = await import('@stacksjs/database')
    const project = await Project.where('team_id', aliceTeam.id).first()
    const feed = await db.selectFrom('activities').selectAll().where('subject_type', '=', 'Project').where('subject_id', '=', project!.id).execute() as Array<{ type: string, causer: string | null }>
    // The rename and the archive are instance updates, which the framework's trail does not
    // record yet (stacksjs/stacks#3591); this becomes created, updated, updated with that fix.
    expect(feed.map(f => f.type)[0]).toBe('project.created')
    expect(feed[0]!.causer).toBe(`User:${alice.id}`)
  })

  it('hides another team\'s project (404) and requires sign-in (401)', async () => {
    const project = await Project.where('team_id', aliceTeam.id).first()
    expect((await actingAs(bob).patch(`/api/projects/${project!.uuid}`, { name: 'Mine now' })).status).toBe(404)
    expect((await actingAs(bob).post(`/api/projects/${project!.uuid}/archive`)).status).toBe(404)
    expect((await featureTest().post('/api/projects', { name: 'Anon' })).status).toBe(401)
    expect((await actingAs(bob).post(`/api/projects/${project!.uuid}/restore`)).status).toBe(404)
  })

  it('restores an archived project, which then accepts changes again', async () => {
    const project = await Project.where('team_id', aliceTeam.id).where('slug', 'signup').first()
    expect((await Project.find(project!.id))?.archivedAt).toBeTruthy()
    expect((await actingAs(alice).post(`/api/projects/${project!.uuid}/restore`)).status).toBe(200)
    expect((await Project.find(project!.id))?.archivedAt).toBeFalsy()
    expect((await actingAs(alice).patch(`/api/projects/${project!.uuid}`, { name: 'Signup Again' })).status).toBe(200)
  })

  it('gives a new user a personal team they can create a project in', async () => {
    const { register } = await import('@stacksjs/auth')
    await register({ email: 'carol@example.test', password: 'correct horse battery staple', name: 'Carol' })
    const carol = await User.where('email', 'carol@example.test').first()
    const membership = await TeamMember.where('user_id', carol.id).first()
    expect(membership?.role).toBe('owner')
    const team = await Team.find(membership.team_id)
    expect(team?.name).toBe('Carol\'s Team')
    // The dashboard asks a new team to accept the terms first (#87).
    expect((await actingAs(carol).post('/api/legal/terms/accept', { version: currentTermsVersion() })).status).toBe(200)
    const created = await actingAs(carol).post('/api/projects', { name: 'First' })
    expect(created.status).toBe(201)
    expect((await Project.where('team_id', membership.team_id).first())?.slug).toBe('first')
  })

  it('creates projects in the team a member switched to', async () => {
    // Alice joins Bob's team as well, then switches to it.
    const bobTeam = (await TeamMember.where('user_id', bob.id).first())!
    await TeamMember.create({ team_id: bobTeam.team_id, user_id: alice.id, role: 'member', status: 'active' })
    const switched = await actingAs(alice).post(`/api/teams/${bobTeam.team_id}/switch`)
    expect(switched.status).toBe(200)
    // The switch pins the team in a cookie, which the browser sends back.
    const pinned = switched.headers.getSetCookie().find(c => c.startsWith('active_team='))
    expect(pinned).toBeDefined()
    const headers = teamHeaders(pinned!.split(';')[0]!.slice('active_team='.length))
    const created = await actingAs(alice).withHeaders(headers).post('/api/projects', { name: 'Shared' })
    expect(created.status).toBe(201)
    expect((await Project.where('slug', 'shared').first())?.team_id).toBe(bobTeam.team_id)
    // A team she is not in cannot be switched to.
    const other = await Team.create({ name: 'Elsewhere' })
    expect((await actingAs(alice).post(`/api/teams/${other.id}/switch`)).status).toBe(403)
  })
})
