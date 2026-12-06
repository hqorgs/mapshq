import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { configureWebhooks, createWebhookEndpoint, resetWebhooks, webhookEndpoints } from '@stacksjs/notifications/webhooks'
import { invalidateEntitlements } from '@stacksjs/payments'
import { actingAs, mailFake, restoreMail } from '@stacksjs/testing'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { beforeTeamDelete } from '../../../app/Support/team-deletion'
import { noticeRecipients, setNoticePreferences, TEAM_NOTICE_KEYS } from '../../../app/Support/team-notices'
import { freshBillingState } from '../../fixtures/billing'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * Team and account settings (#125): what the dashboard learns about the
 * member's role, the team's default project and early usage warnings, each
 * person's team email choices, exporting the audit log, and what deleting a
 * team takes with it.
 */

type Role = 'owner' | 'admin' | 'billing' | 'member' | 'viewer'
const ROLES: Role[] = ['owner', 'admin', 'billing', 'member', 'viewer']

let seq = 0
async function teamWith(name: string): Promise<{ id: number, people: Record<Role, { id: number, email: string }> }> {
  seq += 1
  const team = await Team.create({ name })
  const people = {} as Record<Role, { id: number, email: string }>
  for (const role of ROLES) {
    const email = `${role}${seq}@settings.test`
    const created = await User.create({ name: `${role[0]!.toUpperCase()}${role.slice(1)} ${seq}`, email, password: 'correct horse battery staple' })
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(created.id)).execute()
    await TeamMember.create({ team_id: team.id, user_id: created.id, role, status: 'active' })
    people[role] = { id: Number(created.id), email }
  }
  await recordTermsAcceptance(team.id, currentTermsVersion())
  invalidateEntitlements({ type: 'team', id: team.id })
  return { id: Number(team.id), people }
}

async function project(as: { id: number }, name: string): Promise<string> {
  const res = await actingAs(as).post('/api/projects', { name })
  expect(res.status).toBe(201)
  const data = ((await res.json()) as { data: Record<string, unknown> }).data
  return String(data.uuid ?? data.id)
}

let acme: Awaited<ReturnType<typeof teamWith>>
let globex: Awaited<ReturnType<typeof teamWith>>

describe('team and account settings (#125)', () => {
  beforeAll(async () => {
    await freshBillingState('team-settings')
    acme = await teamWith('Acme Settings')
    globex = await teamWith('Globex Settings')
    configureWebhooks({ enqueue: async () => {}, outbound: { allowPrivate: true, allowHttp: true } })
  }, 60_000)

  beforeEach(() => mailFake())

  afterAll(() => {
    restoreMail()
    resetWebhooks()
  })

  describe('GET /api/team', () => {
    it('tells each role exactly what config/mapshq.ts lets it do', async () => {
      const matrix = config.mapshq.teamPermissions as Record<string, readonly string[]>
      for (const role of ROLES) {
        const res = await actingAs(acme.people[role]).get('/api/team')
        expect(res.status).toBe(200)
        const { data } = await res.json() as { data: any }
        expect(data.team).toMatchObject({ id: acme.id, name: 'Acme Settings' })
        expect(data.role).toBe(role)
        for (const [permission, roles] of Object.entries(matrix))
          expect(data.permissions[permission]).toBe(roles.includes(role))
      }
    })

    it('lists every team of a person in two, marking the current one', async () => {
      const both = acme.people.viewer
      await TeamMember.create({ team_id: globex.id, user_id: both.id, role: 'admin', status: 'active' })
      const { data } = await (await actingAs(both).get('/api/team')).json() as { data: any }
      expect(data.teams.map((t: any) => t.name)).toEqual(['Acme Settings', 'Globex Settings'])
      expect(data.teams.filter((t: any) => t.current).length).toBe(1)
      expect(data.teams.find((t: any) => t.id === globex.id).role).toBe('admin')
      await db.deleteFrom('team_members').where('team_id', '=', globex.id).where('user_id', '=', both.id).execute()
    })

    it('answers 401 signed out', async () => {
      const { http } = await import('@stacksjs/testing')
      expect((await http.get('/api/team')).status).toBe(401)
    })
  })

  describe('team settings', () => {
    it('sets and clears the default project, owners and admins only, and files each change', async () => {
      const checkout = await project(acme.people.owner, 'Checkout')
      await project(acme.people.owner, 'Analytics')

      const read = await (await actingAs(acme.people.viewer).get('/api/team/settings')).json() as { data: any }
      expect(read.data).toMatchObject({ default_project: null, usage_warnings: true })
      expect(read.data.projects.map((p: any) => p.name)).toEqual(['Analytics', 'Checkout'])

      for (const role of ['billing', 'member', 'viewer'] as Role[])
        expect((await actingAs(acme.people[role]).patch('/api/team/settings', { default_project: checkout })).status).toBe(403)

      const set = await actingAs(acme.people.admin).patch('/api/team/settings', { default_project: checkout, usage_warnings: false })
      expect(set.status).toBe(200)
      expect(((await set.json()) as { data: any }).data).toMatchObject({ default_project: checkout, usage_warnings: false })
      const context = await (await actingAs(acme.people.member).get('/api/team')).json() as { data: any }
      expect(context.data.team.default_project).toBe(checkout)

      const entry = await db.selectFrom('activities').selectAll().where('team_id', '=', acme.id).where('type', '=', 'team.settings_updated').orderBy('id', 'desc').executeTakeFirst() as Record<string, any>
      expect(entry.user_id).toBe(acme.people.admin.id)
      expect(JSON.parse(entry.changes)).toEqual({ default_project: { from: null, to: checkout }, usage_warnings: { from: true, to: false } })

      expect(((await (await actingAs(acme.people.owner).patch('/api/team/settings', { default_project: null })).json()) as { data: any }).data.default_project).toBeNull()
    })

    it('refuses another team\'s project, an archived one and values of the wrong kind', async () => {
      const theirs = await project(globex.people.owner, 'Theirs')
      expect((await actingAs(acme.people.owner).patch('/api/team/settings', { default_project: theirs })).status).toBe(422)
      const old = await project(acme.people.owner, 'Old')
      expect((await actingAs(acme.people.owner).post(`/api/projects/${old}/archive`)).status).toBe(200)
      expect((await actingAs(acme.people.owner).patch('/api/team/settings', { default_project: old })).status).toBe(422)
      expect((await actingAs(acme.people.owner).patch('/api/team/settings', { default_project: 7 })).status).toBe(422)
      expect((await actingAs(acme.people.owner).patch('/api/team/settings', { usage_warnings: 'no' })).status).toBe(422)
    })

    it('stops being the default when that project is archived', async () => {
      const soon = await project(acme.people.owner, 'Soon archived')
      await actingAs(acme.people.owner).patch('/api/team/settings', { default_project: soon })
      expect((await actingAs(acme.people.owner).post(`/api/projects/${soon}/archive`)).status).toBe(200)
      const { data } = await (await actingAs(acme.people.owner).get('/api/team/settings')).json() as { data: any }
      expect(data.default_project).toBeNull()
    })
  })

  describe('team email settings', () => {
    it('lists every notice with whether the role gets it and whether it is locked on', async () => {
      const owner = await (await actingAs(acme.people.owner).get('/api/account/notifications')).json() as { data: any[] }
      expect(owner.data.map(n => n.notice)).toEqual(TEAM_NOTICE_KEYS)
      expect(owner.data.find(n => n.notice === 'payment_failed')).toMatchObject({ enabled: true, applies: true, locked: true })
      expect(owner.data.find(n => n.notice === 'usage_warning')).toMatchObject({ applies: true, locked: false })
      const viewer = await (await actingAs(acme.people.viewer).get('/api/account/notifications')).json() as { data: any[] }
      expect(viewer.data.every(n => !n.applies && !n.locked)).toBe(true)
      const admin = await (await actingAs(acme.people.admin).get('/api/account/notifications')).json() as { data: any[] }
      expect(admin.data.find(n => n.notice === 'webhook_disabled')).toMatchObject({ applies: true, locked: false })
    })

    it('stores a person\'s choices and refuses unknown notices or non-booleans', async () => {
      const res = await actingAs(acme.people.billing).put('/api/account/notifications', { notices: { usage_warning: false } })
      expect(res.status).toBe(200)
      expect(((await res.json()) as { data: any[] }).data.find(n => n.notice === 'usage_warning').enabled).toBe(false)
      expect((await actingAs(acme.people.billing).put('/api/account/notifications', { notices: { usage_warnings: false } })).status).toBe(422)
      expect((await actingAs(acme.people.billing).put('/api/account/notifications', { notices: { usage_limit: 'off' } })).status).toBe(422)
      expect((await actingAs(acme.people.billing).put('/api/account/notifications', { notices: ['usage_limit'] })).status).toBe(422)
      await setNoticePreferences(acme.people.billing.id, { usage_warning: true })
    })

    it('leaves out whoever turned a notice off, except owners for the two that stop service', async () => {
      const ids = async (notice: Parameters<typeof noticeRecipients>[1]) => (await noticeRecipients(acme.id, notice)).map(r => r.userId).sort()
      expect(await ids('usage_warning')).toEqual([acme.people.owner.id, acme.people.billing.id].sort())

      await setNoticePreferences(acme.people.billing.id, { usage_warning: false, payment_failed: false })
      await setNoticePreferences(acme.people.owner.id, { usage_warning: false, usage_limit: false, payment_failed: false })
      expect(await ids('usage_warning')).toEqual([])
      expect(await ids('usage_limit')).toEqual([acme.people.owner.id, acme.people.billing.id].sort())
      expect(await ids('payment_failed')).toEqual([acme.people.owner.id])

      await setNoticePreferences(acme.people.admin.id, { webhook_disabled: false })
      expect(await ids('webhook_disabled')).toEqual([acme.people.owner.id])

      await setNoticePreferences(acme.people.billing.id, { usage_warning: true, payment_failed: true })
      await setNoticePreferences(acme.people.owner.id, { usage_warning: true, usage_limit: true, payment_failed: true })
      await setNoticePreferences(acme.people.admin.id, { webhook_disabled: true })
    })
  })

  describe('exporting the audit log', () => {
    it('gives owners and admins every matching entry as CSV, with who did it, and records the export', async () => {
      await db.insertInto('activities').values({
        type: 'api_key.created',
        description: '=HYPERLINK("https://evil.example")',
        causer: `User:${acme.people.member.id}`,
        user_id: acme.people.member.id,
        team_id: acme.id,
        subject_type: 'ApiKey',
        subject_id: 42,
        properties: JSON.stringify({ name: 'Server, "primary"' }),
        created_at: '2026-12-01 10:00:00',
      } as never).execute()

      for (const role of ['billing', 'member', 'viewer'] as Role[])
        expect((await actingAs(acme.people[role]).get('/api/audit-log/export')).status).toBe(403)

      const res = await actingAs(acme.people.admin).get('/api/audit-log/export?action=api_key.*')
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('text/csv')
      expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="mapshq-audit-log-\d{4}-\d{2}-\d{2}\.csv"$/)
      const lines = (await res.text()).trimEnd().split('\r\n')
      expect(lines[0]).toBe('id,created_at,action,description,actor_id,actor_name,actor_email,causer,target_type,target_id,changes,properties,ip_address,request_id')
      expect(lines.length).toBe(2)
      expect(lines[1]).toContain(`,api_key.created,"'=HYPERLINK(""https://evil.example"")",${acme.people.member.id},Member 1,${acme.people.member.email},`)
      expect(lines[1]).toContain('"{""name"":""Server, \\""primary\\""""}"')

      const exported = await db.selectFrom('activities').selectAll().where('team_id', '=', acme.id).where('type', '=', 'audit_log.exported').executeTakeFirst() as Record<string, any>
      expect(exported.user_id).toBe(acme.people.admin.id)
      expect(JSON.parse(exported.properties)).toEqual({ rows: 1, filters: { action: 'api_key.*' } })
    })

    it('refuses filters it cannot read, as the list does', async () => {
      expect((await actingAs(acme.people.owner).get('/api/audit-log/export?action=DROP TABLE')).status).toBe(422)
      expect((await actingAs(acme.people.owner).get('/api/audit-log/export?from=yesterday-ish')).status).toBe(422)
    })

    it('lists everyone in the log for the actor filter, and nobody from another team', async () => {
      const { data } = await (await actingAs(acme.people.owner).get('/api/audit-log/actors')).json() as { data: Array<{ id: number }> }
      const ids = data.map(a => a.id)
      expect(ids).toContain(acme.people.member.id)
      expect(ids).toContain(acme.people.admin.id)
      expect(ids.some(id => Object.values(globex.people).some(p => p.id === id))).toBe(false)
    })
  })

  describe('deleting a team', () => {
    it('is refused while a paid plan is running', async () => {
      await db.insertInto('subscriptions').values({
        type: 'default', plan: 'mapshq_pro_monthly', provider_id: `sub_delete_${globex.id}`, provider_status: 'active', unit_price: 0,
        provider_type: 'stripe', owner_type: 'team', owner_id: String(globex.id), user_id: globex.people.owner.id,
      } as never).execute()
      invalidateEntitlements({ type: 'team', id: globex.id })
      await expect(beforeTeamDelete(globex.id)).rejects.toMatchObject({ status: 409 })
      await db.deleteFrom('subscriptions').where('owner_id', '=', String(globex.id)).execute()
      invalidateEntitlements({ type: 'team', id: globex.id })
    })

    it('revokes every key, archives the projects and removes webhooks and batch jobs', async () => {
      const shop = await project(globex.people.owner, 'Shop')
      const created = await actingAs(globex.people.owner).post(`/api/projects/${shop}/keys`, { name: 'Server', kind: 'secret' })
      expect(created.status).toBe(201)
      const { key } = ((await created.json()) as { data: { key: string } }).data
      expect((await fetchSuggest(key)).status).toBe(200)

      await createWebhookEndpoint({ type: 'team', id: globex.id }, { url: 'http://127.0.0.1:9/hook', events: ['*'] })
      const shopRow = await db.selectFrom('projects').select(['id']).where('uuid', '=', shop).executeTakeFirst() as { id: number }
      await db.insertInto('geocode_batches').values({
        public_id: `batch_${'d'.repeat(31)}${globex.id}`, team_id: globex.id, project_id: shopRow.id, api_key_id: 1, status: 'completed', rows: 1, processed: 1,
        input_path: '/nonexistent/in.ndjson', result_path: '/nonexistent/out.ndjson',
      } as never).execute()

      const summary = await beforeTeamDelete(globex.id)
      expect(summary).toMatchObject({ keys: 1, webhooks: 1, batches: 1 })
      expect(summary.projects).toBeGreaterThanOrEqual(1)

      expect((await fetchSuggest(key)).status).toBe(401)
      expect(await webhookEndpoints({ type: 'team', id: globex.id })).toEqual([])
      expect(await db.selectFrom('geocode_batches').select(['id']).where('team_id', '=', globex.id).execute()).toEqual([])
      const open = await db.selectFrom('projects').select(['id']).where('team_id', '=', globex.id).where('archived_at', 'is', null).execute()
      expect(open).toEqual([])
      const revoked = await db.selectFrom('activities').selectAll().where('team_id', '=', globex.id).where('type', '=', 'api_key.revoked').executeTakeFirst() as Record<string, any>
      expect(JSON.parse(revoked.properties)).toMatchObject({ reason: 'team_deleted' })
    })
  })
})

async function fetchSuggest(key: string) {
  const { http } = await import('@stacksjs/testing')
  return await http.get('/v1/suggest', { query: { q: '1600 pennsy' }, headers: { 'X-MapsHQ-Key': key } })
}
