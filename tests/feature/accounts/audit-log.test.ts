import type { FakeStripe } from '../../fixtures/stripe'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { invalidateEntitlements } from '@stacksjs/payments'
import { actingAs, featureTest, http, mailFake, restoreMail } from '@stacksjs/testing'
import PruneAuditLogJob from '../../../app/Jobs/PruneAuditLogJob'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { freshBillingState } from '../../fixtures/billing'
import { startFakeStripe } from '../../fixtures/stripe'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * The team's audit log (#85): keys, projects, members, ownership and the plan,
 * each with who did it - a member, or `system` for Stripe - read by the team's
 * owners and admins only, never holding a key, a hash or a token, and pruned
 * after the retention period.
 */

type Role = 'owner' | 'admin' | 'billing' | 'member' | 'viewer'

let stripeFake: FakeStripe
let team: { id: number }
let other: { id: number }
const people = {} as Record<Role, { id: number }>
let outsider: { id: number }
let project: { uuid: string }
const plaintexts: string[] = []

async function user(name: string) {
  const created = await User.create({ name, email: `${name.toLowerCase()}@audit.test`, password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(created.id)).execute()
  return created
}

type Entry = { id: number, action: string, actor: { user_id: number | null, causer: string | null }, target: { type: string | null, id: number | null }, properties: any, changes: any, created_at: string }
type Page = { data: Entry[], next_before: number | null }

const log = async (as: { id: number } = people.owner, query = ''): Promise<Page> => {
  const response = await actingAs(as).get(`/api/audit-log${query}`)
  expect(response.status).toBe(200)
  return await response.json() as Page
}
const actions = (page: Page) => page.data.map(e => e.action)

describe('the team\'s audit log (#85)', () => {
  beforeAll(async () => {
    await freshBillingState('audit-sample')
    stripeFake = startFakeStripe()
    team = await Team.create({ name: 'Audit Co' })
    for (const role of ['owner', 'admin', 'billing', 'member', 'viewer'] as Role[]) {
      people[role] = await user(`Audit${role}`)
      await TeamMember.create({ team_id: team.id, user_id: people[role].id, role, status: 'active' })
    }
    await recordTermsAcceptance(team.id, currentTermsVersion())
    other = await Team.create({ name: 'Other Audit Co' })
    outsider = await user('AuditOutsider')
    await TeamMember.create({ team_id: other.id, user_id: outsider.id, role: 'owner', status: 'active' })
    await recordTermsAcceptance(other.id, currentTermsVersion())
    invalidateEntitlements()
  }, 60_000)

  beforeEach(() => mailFake())

  afterAll(() => {
    restoreMail()
    stripeFake.stop()
  })

  it('records a project created through the API, by the member who did it', async () => {
    const created = await actingAs(people.member).post('/api/projects', { name: 'Checkout' })
    expect(created.status).toBe(201)
    project = ((await created.json()) as { data: { uuid?: string, id?: string } }).data as { uuid: string }
    project = { uuid: String((project as any).uuid ?? (project as any).id) }
    const [entry] = (await log(people.owner, '?action=project.created')).data
    expect(entry).toMatchObject({ action: 'project.created', actor: { user_id: people.member.id, causer: `User:${people.member.id}` }, target: { type: 'Project' } })
  })

  it('records creating, changing, rotating and revoking a key, with the actor and never the key', async () => {
    const created = await actingAs(people.admin).post(`/api/projects/${project.uuid}/keys`, { name: 'Server', kind: 'secret' })
    expect(created.status).toBe(201)
    const key = ((await created.json()) as { data: { id: string, key: string, hint: string } }).data
    plaintexts.push(key.key)
    expect((await actingAs(people.admin).patch(`/api/projects/${project.uuid}/keys/${key.id}`, { name: 'Server (prod)' })).status).toBe(200)
    const rotated = await actingAs(people.member).post(`/api/projects/${project.uuid}/keys/${key.id}/rotate`)
    expect(rotated.status).toBe(201)
    const successor = ((await rotated.json()) as { data: { id: string, key: string } }).data
    plaintexts.push(successor.key)
    expect((await actingAs(people.owner).post(`/api/projects/${project.uuid}/keys/${successor.id}/revoke`)).status).toBe(200)

    const keys = await log(people.owner, '?action=api_key.*')
    expect(actions(keys)).toEqual(['api_key.revoked', 'api_key.rotated', 'api_key.updated', 'api_key.created'])
    const [revoked, rotation, updated, creation] = keys.data
    expect(creation).toMatchObject({ actor: { user_id: people.admin.id }, target: { type: 'ApiKey' }, properties: { key: key.id, name: 'Server', kind: 'secret', hint: key.hint, project: project.uuid } })
    expect(updated!.changes).toEqual({ name: { from: 'Server', to: 'Server (prod)' } })
    expect(rotation).toMatchObject({ actor: { user_id: people.member.id }, properties: { key: key.id, successor: successor.id } })
    expect(revoked).toMatchObject({ actor: { user_id: people.owner.id }, properties: { key: successor.id } })
  })

  it('records a plan change asked for by a member, and the changes Stripe makes as system', async () => {
    const started = await (await actingAs(people.billing).post('/api/billing/checkout', { plan: 'mapshq_pro_monthly' })).json() as { data: { id: string } }
    const subscription = stripeFake.completeCheckout(started.data.id)
    const session = stripeFake.sessions.get(started.data.id)!
    const event = stripeFake.signedEvent('checkout.session.completed', { id: session.id, object: 'checkout.session', mode: 'subscription', subscription: subscription.id, customer: session.customer })
    expect((await http.post('/webhooks/payments', { body: event.body, headers: event.headers })).status).toBeLessThan(300)
    expect((await actingAs(people.billing).post('/api/billing/plan', { plan: 'mapshq_business_monthly' })).status).toBe(200)

    const started_ = (await log(people.owner, '?action=subscription.started')).data
    expect(started_).toHaveLength(1)
    expect(started_[0]).toMatchObject({ actor: { user_id: null, causer: 'system' }, properties: { price: 'mapshq_pro_monthly', status: 'active' } })

    const [requested] = (await log(people.owner, '?action=billing.plan_change_requested')).data
    expect(requested).toMatchObject({ actor: { user_id: people.billing.id }, properties: { at: 'now' }, changes: { price: { from: 'mapshq_pro_monthly', to: 'mapshq_business_monthly' } } })

    const [changed] = (await log(people.owner, '?action=subscription.plan_changed')).data
    expect(changed).toMatchObject({ actor: { user_id: null, causer: 'system' }, changes: { price: { from: 'mapshq_pro_monthly', to: 'mapshq_business_monthly' } } })

    // Filtering by actor: what Stripe did, and what one member did.
    expect(actions(await log(people.owner, '?actor=system')).every(a => a.startsWith('subscription.'))).toBe(true)
    expect(actions(await log(people.owner, `?actor=${people.billing.id}`))).toEqual(['billing.plan_change_requested'])
  })

  it('records the framework\'s member changes in the same log', async () => {
    const invited = await actingAs(people.admin).post(`/api/teams/${team.id}/invitations`, { email: 'new@audit.test', role: 'viewer' })
    expect(invited.status).toBe(201)
    const viewer = await db.selectFrom('team_members').select(['id']).where('team_id', '=', team.id).where('user_id', '=', people.viewer.id).executeTakeFirst() as { id: number }
    expect((await actingAs(people.owner).patch(`/api/teams/${team.id}/members/${viewer.id}`, { role: 'member' })).status).toBe(200)

    const members = await log(people.owner, '?action=team.*')
    expect(actions(members)).toEqual(['team.member_updated', 'team.member_invited'])
    expect(members.data[0]).toMatchObject({ actor: { user_id: people.owner.id }, changes: { role: { from: 'viewer', to: 'member' } } })
    expect(members.data[1]).toMatchObject({ actor: { user_id: people.admin.id }, properties: { email: 'new@audit.test', role: 'viewer' } })
  })

  it('never holds key material, a hash or a token', async () => {
    const rows = await db.selectFrom('activities').selectAll().execute() as Array<Record<string, unknown>>
    const text = JSON.stringify(rows)
    for (const plaintext of plaintexts)
      expect(text).not.toContain(plaintext)
    expect(text).not.toMatch(/mapshq_sk_[A-Za-z0-9]{12,}/)
    expect(text).not.toMatch(/"(?:key_hash|token_hash|password|secret|token)"/)
    const hashes = await db.selectFrom('api_keys').select(['key_hash']).execute() as Array<{ key_hash: string }>
    for (const { key_hash } of hashes)
      expect(text).not.toContain(key_hash)
  })

  it('is read by the team\'s owners and admins only, and only for their own team', async () => {
    for (const role of ['billing', 'member', 'viewer'] as Role[])
      expect((await actingAs(people[role]).get('/api/audit-log')).status).toBe(403)
    expect((await featureTest().get('/api/audit-log')).status).toBe(401)
    expect((await log(people.admin)).data.length).toBeGreaterThan(0)
    expect((await log(outsider)).data).toEqual([])
    // The framework's own activity routes show a person their own rows, not the team's.
    const own = await (await actingAs(people.viewer).get('/api/activities')).json() as { data?: Array<{ user_id?: number, userId?: number }> }
    for (const row of own.data ?? [])
      expect(Number(row.user_id ?? row.userId)).toBe(people.viewer.id)
  })

  it('has no way to change or delete an entry', async () => {
    const [entry] = (await log()).data
    for (const method of ['patch', 'put', 'delete'] as const) {
      expect([404, 405]).toContain((await (actingAs(people.owner) as any)[method](`/api/audit-log/${entry!.id}`, {})).status)
      expect([404, 405]).toContain((await (actingAs(people.owner) as any)[method](`/api/activities/${entry!.id}`, {})).status)
    }
    expect(await db.selectFrom('activities').select(['id']).where('id', '=', entry!.id).executeTakeFirst()).toBeTruthy()
  })

  it('pages newest first and filters by target and date', async () => {
    const all = await log(people.owner, '?limit=100')
    const first = await log(people.owner, '?limit=2')
    expect(first.data.map(e => e.id)).toEqual(all.data.slice(0, 2).map(e => e.id))
    const second = await log(people.owner, `?limit=2&before=${first.next_before}`)
    expect(second.data.map(e => e.id)).toEqual(all.data.slice(2, 4).map(e => e.id))

    const keyId = all.data.find(e => e.action === 'api_key.created')!.target.id
    expect(actions(await log(people.owner, `?target=ApiKey:${keyId}`))).toEqual(['api_key.rotated', 'api_key.updated', 'api_key.created'])
    expect((await log(people.owner, '?to=2000-01-01')).data).toEqual([])
    expect((await log(people.owner, `?from=${new Date().toISOString().slice(0, 10)}`)).data.length).toBe(all.data.length)

    for (const bad of ['?limit=0', '?limit=101', '?actor=someone', '?action=DROP', '?target=apikey', '?from=yesterday', '?before=-1'])
      expect((await actingAs(people.owner).get(`/api/audit-log${bad}`)).status).toBe(422)
  })

  it('prunes entries older than the retention period', async () => {
    const old = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 19).replace('T', ' ')
    await db.insertInto('activities').values({ type: 'api_key.created', description: 'old', subject_type: 'ApiKey', subject_id: 1, team_id: team.id, created_at: old } as never).execute()
    const before = (await db.selectFrom('activities').select(['id']).execute()).length
    await PruneAuditLogJob.handle()
    const after = await db.selectFrom('activities').select(['id', 'description']).execute() as Array<{ description: string }>
    expect(after.length).toBe(before - 1)
    expect(after.map(r => r.description)).not.toContain('old')
  })
})
