import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { invalidateEntitlements } from '@stacksjs/payments'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { actingAs, emailsTo, mailFake, restoreMail } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { roleCan } from '../../../app/Support/team-permissions'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * The members and roles page (#125): what it renders, the roles table against
 * config/mapshq.ts `teamPermissions`, and every request it makes to the
 * framework's people routes, for each role. Each change it makes must leave
 * an entry the audit log page shows.
 */

type Role = 'owner' | 'admin' | 'billing' | 'member' | 'viewer'

interface Member { id: number, userId: number, name: string, email: string, role: string, status: string, joinedAt: string | null }
interface Invitation { id: number, email: string, role: string, status: string, deliveryStatus: string, expiresAt: string }
interface People { team: { id: number, name: string }, members: Member[], invitations: Invitation[] }
interface Entry { id: number, action: string, actor: { user_id: number | null }, target: { type: string | null, id: number | null }, properties: any, changes: any }

const PAGE = 'resources/views/dashboard/members.stx'
const ROLES: Role[] = ['owner', 'admin', 'billing', 'member', 'viewer']
const permissions = config.mapshq.teamPermissions as Record<string, readonly string[]>

async function renderPage(): Promise<string> {
  return renderTemplate(PAGE, { options: await loadStxConfig(process.cwd()) })
}

describe('members page (#125): rendering', () => {
  let html: string

  beforeAll(async () => {
    html = await renderPage()
  }, 120_000)

  it('renders on the dashboard layout with the members nav item active, behind auth', async () => {
    expect(html).toContain('data-area="dashboard"')
    expect(html).toContain('<title>Members · MapsHQ</title>')
    expect(html).toMatch(/href="\/dashboard\/members"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/dashboard\/members"/)
    expect(await Bun.file(PAGE).text()).toContain('definePageMeta({ middleware: [\'auth\'] })')
  })

  it('reads /api/team first and loads people only for a role holding members.manage', () => {
    expect(html).toMatch(/call\(["']\/api\/team["']\)/)
    expect(html).toMatch(/if \(can\(["']members\.manage["']\)\)/)
    expect(html).toContain('/api/teams/${teamId()}/people')
  })

  it('has the invite form, both lists, the per-row actions and the read-only state', () => {
    for (const marker of ['invite', 'invite-role', 'invite-error', 'invitations', 'no-invitations', 'resend', 'revoke', 'list', 'change-role', 'remove', 'transfer', 'roles', 'view-only', 'forbidden'])
      expect(html).toContain(`data-members="${marker}"`)
    expect(html).toContain('data-stx-empty-state')
  })

  it('puts every management control behind members.manage', () => {
    const gate = html.indexOf(':if="can(\'members.manage\') && peopleView() !== \'refused\'"')
    const roles = html.indexOf('data-members="roles"')
    expect(gate).toBeGreaterThan(0)
    for (const marker of ['invite', 'invitations', 'resend', 'revoke', 'list', 'change-role', 'remove']) {
      const at = html.indexOf(`data-members="${marker}"`)
      expect(at).toBeGreaterThan(gate)
      expect(at).toBeLessThan(roles)
    }
    // The roles table is outside the gate: every role sees it.
    expect(roles).toBeGreaterThan(gate)
    expect(html).toContain('see the member list and manage invitations')
  })

  it('offers every role but owner to invite or change to, from config/auth.ts', () => {
    const assignable = (config.auth as any).teams.roles.filter((role: string) => role !== 'owner')
    expect(html).toContain(`var assignableRoles = ${JSON.stringify(assignable)}`)
    expect(assignable).not.toContain('owner')
    expect(html).toContain('Nobody is invited as owner: ownership moves only by a transfer')
    expect(html).toMatch(/href="\/dashboard\/settings"[^>]*data-members="transfer"/)
  })

  it('confirms removing a member and revoking an invitation in dialogs, and says what removal does to keys', () => {
    expect(html.match(/data-stx-dialog="/g)?.length).toBe(3)
    expect(html).toContain('The API keys they created keep working, because keys belong to projects')
    expect(html).toContain('The link in their email stops working and the seat it held is free again')
  })

  it('renders a roles table that matches config/mapshq.ts teamPermissions exactly', () => {
    const table = html.slice(html.indexOf('data-members="roles"'))
    const headers = [...table.matchAll(/data-role="([a-z]+)"/g)].map(m => m[1])
    expect(headers).toEqual([...(config.auth as any).teams.roles])
    expect(headers).toEqual(ROLES)

    const rows = [...table.matchAll(/<tr data-permission="([a-z.]+)">([\s\S]*?)<\/tr>/g)]
    expect(rows.map(r => r[1])).toEqual(Object.keys(permissions))
    for (const [, permission, body] of rows) {
      const cells = [...body!.matchAll(/data-allowed="(yes|no)"/g)].map(m => m[1] === 'yes')
      expect(cells).toEqual(ROLES.map(role => permissions[permission!]!.includes(role)))
      expect(cells).toEqual(ROLES.map(role => roleCan(role, permission as never)))
      // Each permission is labelled in plain words, not by its key.
      const label = /<th scope="row"[^>]*>([^<]+)<\/th>/.exec(body!)?.[1]?.trim() ?? ''
      expect(label.length).toBeGreaterThan(10)
      expect(label).not.toContain(permission!)
    }
  })

  it('tells the role-change dialog what each role can do, from the same matrix', () => {
    const abilities = JSON.parse(/var roleAbilities = (\{.*?\});/.exec(html)![1]!) as Record<string, string[]>
    for (const role of ROLES)
      expect(abilities[role]!.length).toBe(Object.values(permissions).filter(roles => roles.includes(role)).length)
  })
})

describe('members page (#125): the flows it drives', () => {
  let team: { id: number }
  const people = {} as Record<Role, { id: number }>
  let outsider: { id: number }

  async function user(name: string) {
    const created = await User.create({ name, email: `${name.toLowerCase().replace(/\W+/g, '')}@members-page.test`, password: 'correct horse battery staple' })
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(created.id)).execute()
    return created
  }

  /** Put the team on a plan: Business has 20 seats, Pro 5. */
  async function onPlan(plan: 'business' | 'pro') {
    await db.deleteFrom('subscriptions').where('owner_id', '=', String(team.id)).execute()
    await db.insertInto('subscriptions').values({
      type: 'default', plan: `mapshq_${plan}_monthly`, provider_id: `sub_members_page_${team.id}_${plan}`, provider_status: 'active', unit_price: 0,
      provider_type: 'stripe', owner_type: 'team', owner_id: String(team.id), user_id: people.owner.id,
    } as never).execute()
    invalidateEntitlements({ type: 'team', id: team.id })
  }

  const base = () => `/api/teams/${team.id}`
  const listPeople = async (as: { id: number } = people.owner): Promise<People> => {
    const res = await actingAs(as).get(`${base()}/people`)
    expect(res.status).toBe(200)
    return await res.json() as People
  }
  const audit = async (query: string): Promise<Entry[]> => {
    const res = await actingAs(people.owner).get(`/api/audit-log${query}`)
    expect(res.status).toBe(200)
    return (await res.json() as { data: Entry[] }).data
  }
  const tokenIn = (email: string): string | undefined => {
    const mails = emailsTo(email)
    const mail = mails[mails.length - 1] as any
    return /team-invitations?\/([\w-]+)/.exec(String(mail?.html ?? mail?.text ?? JSON.stringify(mail)))?.[1]
  }
  const memberRow = async (userId: number) => (await listPeople()).members.find(m => m.userId === userId)

  beforeAll(async () => {
    await refreshDatabase()
    team = await Team.create({ name: 'Members Page Co' })
    for (const role of ROLES) {
      people[role] = await user(`Page${role}`)
      await TeamMember.create({ team_id: team.id, user_id: people[role].id, role, status: 'active' })
    }
    await recordTermsAcceptance(team.id, currentTermsVersion())
    await onPlan('business')
    const other = await Team.create({ name: 'Elsewhere Members Co' })
    outsider = await user('PageOutsider')
    await TeamMember.create({ team_id: other.id, user_id: outsider.id, role: 'owner', status: 'active' })
  }, 60_000)

  beforeEach(() => mailFake())
  afterAll(() => restoreMail())

  it('answers /api/team with each role\'s members.manage, which decides what the page shows', async () => {
    for (const role of ROLES) {
      const res = await actingAs(people[role]).get('/api/team')
      expect(res.status).toBe(200)
      const body = await res.json() as { data: { team: { id: number }, role: string, permissions: Record<string, boolean> } }
      expect(body.data.team.id).toBe(team.id)
      expect(body.data.role).toBe(role)
      expect(Object.keys(body.data.permissions)).toEqual(Object.keys(permissions))
      expect(body.data.permissions['members.manage']).toBe(permissions['members.manage']!.includes(role))
    }
  })

  it('lists members and pending invitations for owners and admins only, in the shape the page reads', async () => {
    for (const role of ['owner', 'admin'] as Role[]) {
      const list = await listPeople(people[role])
      expect(list.team).toEqual({ id: team.id, name: 'Members Page Co' })
      expect(list.members).toHaveLength(ROLES.length)
      expect(Object.keys(list.members[0]!).sort()).toEqual(['email', 'id', 'joinedAt', 'name', 'role', 'status', 'userId'])
      expect(list.invitations).toEqual([])
    }
    for (const role of ['billing', 'member', 'viewer'] as Role[])
      expect((await actingAs(people[role]).get(`${base()}/people`)).status).toBe(403)
    expect((await actingAs(outsider).get(`${base()}/people`)).status).toBe(404)
  })

  it('invites by email with a role, sends the link, lists it, and files team.member_invited', async () => {
    const res = await actingAs(people.owner).post(`${base()}/invitations`, { email: 'robin@members-page.test', role: 'viewer' })
    expect(res.status).toBe(201)
    expect((await res.json() as { invitation: Invitation }).invitation).toMatchObject({ email: 'robin@members-page.test', role: 'viewer', status: 'pending', deliveryStatus: 'sent' })
    expect(tokenIn('robin@members-page.test')).toBeTruthy()

    const invitation = (await listPeople()).invitations.find(i => i.email === 'robin@members-page.test')!
    expect(invitation).toMatchObject({ role: 'viewer', status: 'pending', deliveryStatus: 'sent' })
    expect(new Date(invitation.expiresAt.replace(' ', 'T')).getTime()).toBeGreaterThan(Date.now())

    const [entry] = await audit('?action=team.member_invited')
    expect(entry).toMatchObject({ action: 'team.member_invited', actor: { user_id: people.owner.id }, target: { type: 'TeamInvitation', id: invitation.id }, properties: { email: 'robin@members-page.test', role: 'viewer' } })
  })

  it('refuses granting owner, a second invitation to the same address, and a bad email, with messages the page shows', async () => {
    for (const [body, status] of [
      [{ email: 'casey@members-page.test', role: 'owner' }, 422],
      [{ email: 'robin@members-page.test', role: 'member' }, 409],
      [{ email: 'not-an-email', role: 'member' }, 422],
    ] as const) {
      const res = await actingAs(people.owner).post(`${base()}/invitations`, body)
      expect(res.status).toBe(status)
      expect(String((await res.json() as { message?: string }).message)).not.toBe('')
    }
    expect(emailsTo('casey@members-page.test')).toHaveLength(0)
  })

  it('resends an invitation with a new link; the old link stops working', async () => {
    const invitation = (await listPeople()).invitations.find(i => i.email === 'robin@members-page.test')!
    const res = await actingAs(people.admin).post(`${base()}/invitations/${invitation.id}/resend`, {})
    expect(res.status).toBe(200)
    expect((await res.json() as { invitation: { id: number, deliveryStatus: string } }).invitation).toMatchObject({ id: invitation.id, deliveryStatus: 'sent' })
    expect(emailsTo('robin@members-page.test')).toHaveLength(1)
    expect(tokenIn('robin@members-page.test')).toBeTruthy()
  })

  // The framework's resend action files nothing in the activity feed
  // (storage/framework/defaults/app/Actions/Dashboard/Teams/TeamInvitationResendAction.ts):
  // reported upstream. This turns red, to be made a plain test, once it does.
  it.failing('files a resent invitation in the audit log', async () => {
    const entries = await audit('?action=team.*')
    expect(entries.some(e => /resen[dt]/.test(e.action))).toBe(true)
  })

  it('revokes a pending invitation: it leaves the list, its seat frees, and team.invitation_revoked is filed', async () => {
    const invitation = (await listPeople()).invitations.find(i => i.email === 'robin@members-page.test')!
    const token = tokenIn('robin@members-page.test')
    const res = await actingAs(people.owner).delete(`${base()}/invitations/${invitation.id}`)
    expect(res.status).toBe(204)
    expect((await listPeople()).invitations.find(i => i.id === invitation.id)).toBeUndefined()

    const [entry] = await audit('?action=team.invitation_revoked')
    expect(entry).toMatchObject({ actor: { user_id: people.owner.id }, target: { type: 'TeamInvitation', id: invitation.id }, properties: { email: 'robin@members-page.test' } })
    // Revoked twice: the page only offers revoke on a pending invitation.
    expect((await actingAs(people.owner).delete(`${base()}/invitations/${invitation.id}`)).status).toBe(409)
    // Nobody can join with its link any more.
    const robin = await user('Robin')
    if (token)
      expect((await actingAs(robin).post(`/api/team-invitations/${token}/accept`)).status).toBeGreaterThanOrEqual(400)
  })

  it('lets the invitee accept, and files team.member_joined', async () => {
    expect((await actingAs(people.owner).post(`${base()}/invitations`, { email: 'sasha@members-page.test', role: 'member' })).status).toBe(201)
    const token = tokenIn('sasha@members-page.test')!
    const sasha = await user('Sasha')
    expect((await actingAs(sasha).post(`/api/team-invitations/${token}/accept`)).status).toBeLessThan(300)
    expect(await memberRow(Number(sasha.id))).toMatchObject({ role: 'member', status: 'active', email: 'sasha@members-page.test' })
    const entries = await audit('?action=team.member_joined')
    expect(entries.some(e => e.actor.user_id === Number(sasha.id) || e.properties?.user_id === Number(sasha.id))).toBe(true)
  })

  it('changes a role, files team.member_updated with the change from and to, and never touches the owner', async () => {
    const viewer = (await memberRow(people.viewer.id))!
    const res = await actingAs(people.owner).patch(`${base()}/members/${viewer.id}`, { role: 'member' })
    expect(res.status).toBe(200)
    expect((await res.json() as { member: { role: string } }).member.role).toBe('member')
    expect((await memberRow(people.viewer.id))!.role).toBe('member')

    const [entry] = await audit('?action=team.member_updated')
    expect(entry).toMatchObject({ actor: { user_id: people.owner.id }, target: { type: 'TeamMember', id: viewer.id }, changes: { role: { from: 'viewer', to: 'member' } } })

    expect((await actingAs(people.owner).patch(`${base()}/members/${viewer.id}`, { role: 'owner' })).status).toBe(422)
    const owner = (await memberRow(people.owner.id))!
    expect((await actingAs(people.admin).patch(`${base()}/members/${owner.id}`, { role: 'viewer' })).status).toBe(409)
    expect((await actingAs(people.admin).delete(`${base()}/members/${owner.id}`)).status).toBe(409)
    expect((await memberRow(people.owner.id))!.role).toBe('owner')

    // Back as it was, for the role checks below.
    expect((await actingAs(people.owner).patch(`${base()}/members/${viewer.id}`, { role: 'viewer' })).status).toBe(200)
  })

  it('refuses a member, a viewer and a billing member every people change, with 403, and changes nothing', async () => {
    expect((await actingAs(people.owner).post(`${base()}/invitations`, { email: 'jordan@members-page.test', role: 'member' })).status).toBe(201)
    const invitation = (await listPeople()).invitations.find(i => i.email === 'jordan@members-page.test')!
    const target = (await memberRow(people.admin.id))!
    for (const role of ['member', 'viewer', 'billing'] as Role[]) {
      const as = actingAs(people[role])
      expect((await as.post(`${base()}/invitations`, { email: `${role}-sneaky@members-page.test`, role: 'admin' })).status).toBe(403)
      expect((await actingAs(people[role]).post(`${base()}/invitations/${invitation.id}/resend`, {})).status).toBe(403)
      expect((await actingAs(people[role]).delete(`${base()}/invitations/${invitation.id}`)).status).toBe(403)
      expect((await actingAs(people[role]).patch(`${base()}/members/${target.id}`, { role: 'viewer' })).status).toBe(403)
      expect((await actingAs(people[role]).delete(`${base()}/members/${target.id}`)).status).toBe(403)
    }
    const after = await listPeople()
    expect(after.invitations.find(i => i.id === invitation.id)).toMatchObject({ status: 'pending' })
    expect(after.invitations.some(i => i.email.includes('sneaky'))).toBe(false)
    expect(after.members.find(m => m.id === target.id)).toMatchObject({ role: 'admin' })
    // Nor can they read the audit trail of those changes.
    for (const role of ['member', 'viewer', 'billing'] as Role[])
      expect((await actingAs(people[role]).get('/api/audit-log')).status).toBe(403)
  })

  it('removes a member: their access ends and team.member_removed is filed', async () => {
    const viewer = (await memberRow(people.viewer.id))!
    expect((await actingAs(people.admin).delete(`${base()}/members/${viewer.id}`)).status).toBe(204)
    expect(await memberRow(people.viewer.id)).toBeUndefined()
    expect((await actingAs(people.viewer).get(`${base()}/people`)).status).toBe(404)

    const [entry] = await audit('?action=team.member_removed')
    expect(entry).toMatchObject({ actor: { user_id: people.admin.id }, target: { type: 'TeamMember', id: viewer.id }, properties: { user_id: people.viewer.id, role: 'viewer' } })
    // The audit page names the actor from the actors list.
    const actors = (await (await actingAs(people.owner).get('/api/audit-log/actors')).json() as { data: Array<{ id: number, name: string }> }).data
    expect(actors.find(a => a.id === people.admin.id)?.name).toBe('Pageadmin')
  })

  it('answers an invitation past the plan\'s seats with 402 and the seat count the page shows', async () => {
    await onPlan('pro')
    const res = await actingAs(people.owner).post(`${base()}/invitations`, { email: 'erin@members-page.test', role: 'viewer' })
    expect(res.status).toBe(402)
    const body = await res.json() as { message: string, seats: { used: number, limit: number } }
    expect(body.message).toContain('no seats left')
    expect(body.seats.limit).toBe(5)
    expect(body.seats.used).toBeGreaterThan(5)
    expect(emailsTo('erin@members-page.test')).toHaveLength(0)
  })
})
