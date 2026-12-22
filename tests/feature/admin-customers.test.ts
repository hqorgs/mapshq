import type { FakeStripe } from '../fixtures/stripe'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { invalidateEntitlements } from '@stacksjs/payments'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { actingAs, http } from '@stacksjs/testing'
import { resolve } from 'node:path'
import { activeGrants, entitlementsFor } from '../../app/Billing/entitlements'
import { flushUsage } from '../../app/Billing/meter'
import { clearUsageCache, usageReport } from '../../app/Billing/usage'
import { listAuditLog } from '../../app/Audit/log'
import { clearTeamSuspensionCache, teamSuspension } from '../../app/Support/suspension'
import Project from '../../app/Models/Project'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'
import { startFakeStripe } from '../fixtures/stripe'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }

/**
 * Customer lookup, usage inspection and support actions (#127). Staff find an
 * account by what a customer gives them, see what the customer sees, and act
 * with a reason that other staff can read. Nothing an admin endpoint returns
 * carries a secret.
 */

type Plan = { key: string, limits: Record<string, number | null> }
const plan = (key: string): Plan => (config.saas as unknown as { plans: Plan[] }).plans.find(p => p.key === key)!

async function person(email: string, verified = true): Promise<{ id: number }> {
  const user = await User.create({ name: email.split('@')[0], email, password: 'correct horse battery staple' })
  if (verified)
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  return { id: Number(user.id) }
}

/** A page as the server renders it, and the status its server script set (`notFound()`). */
async function page(view: string, context: Record<string, unknown> = {}): Promise<{ status: number, html: string }> {
  const ctx: Record<string, unknown> = { params: {}, query: {}, ...context }
  const html = await renderTemplate(resolve('resources/views', view), { options: await loadStxConfig(), context: ctx })
  return { status: Number(ctx.__stxResponseStatus ?? 200), html }
}

const json = async (res: Response) => (await res.json() as { data: any }).data

describe('admin: customers and support (#127)', () => {
  let staff: { id: number }
  let customerUser: { id: number }
  let teamId: number
  let projectId: number
  let projectUuid: string
  let key: { plaintext: string, uuid: string, hint: string }
  let headers: Record<string, string>
  let stripeFake: FakeStripe
  let freeBefore: Record<string, number | null> = {}
  const secrets: string[] = []

  beforeAll(async () => {
    await freshBillingState('admin-customers-sample')
    stripeFake = startFakeStripe()
    freeBefore = { ...plan('free').limits }
    Object.assign(plan('free').limits, { requests: 3 })
    invalidateEntitlements()

    staff = await person('support@mapshq.org')
    customerUser = await person('dana@acme.test')
    ;({ teamId, projectId } = await testProject('Acme Geocoding'))
    await db.insertInto('team_members').values({ team_id: teamId, user_id: customerUser.id, role: 'owner', status: 'active', uuid: crypto.randomUUID() } as never).execute()
    projectUuid = String((await Project.find(projectId))!.uuid)
    const created = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'Checkout form', kind: 'secret', scopes: ['geocode'] })
    key = { plaintext: created.plaintext, uuid: String(created.key.uuid), hint: created.key.hint }
    headers = { 'X-MapsHQ-Key': key.plaintext }
    const row = await db.selectFrom('api_keys').select(['key_hash']).where('uuid', '=', key.uuid).executeTakeFirst() as { key_hash: string }
    secrets.push(key.plaintext, key.plaintext.slice(-12), row.key_hash)
    const users = await db.selectFrom('users').select(['password']).execute() as Array<{ password: string }>
    secrets.push(...users.map(u => u.password).filter(Boolean))
  }, 60_000)

  beforeEach(() => {
    resetThrottle()
    clearUsageCache()
  })

  afterAll(async () => {
    Object.assign(plan('free').limits, freeBefore)
    invalidateEntitlements()
    stripeFake.stop()
    await flushUsage()
  })

  it('refuses everyone but verified staff', async () => {
    for (const path of ['/api/admin/customers?q=acme', `/api/admin/customers/${teamId}`, `/api/admin/customers/${teamId}/usage`, '/api/admin/attention']) {
      expect((await http.get(path)).status).toBe(401)
      expect((await actingAs(customerUser).get(path)).status).toBe(403)
      expect((await actingAs(staff).get(path)).status).toBe(200)
    }
    expect((await actingAs(customerUser).post(`/api/admin/customers/${teamId}/suspend`, { reason: 'nope' })).status).toBe(403)
  })

  it('finds the account by team name, member email, project id, the key in any form, and a request id', async () => {
    const search = async (q: string) => await json(await actingAs(staff).get(`/api/admin/customers?q=${encodeURIComponent(q)}`)) as Array<{ teamId: number, matched: string, detail: string }>
    expect((await search('acme geo')).map(h => [h.teamId, h.matched])).toContainEqual([teamId, 'team'])
    expect(await search('dana@acme')).toContainEqual(expect.objectContaining({ teamId, matched: 'member', detail: 'dana@acme.test' }))
    expect(await search(projectUuid)).toContainEqual(expect.objectContaining({ teamId, matched: 'project' }))
    expect(await search(String(projectId))).toContainEqual(expect.objectContaining({ teamId, matched: 'project' }))
    // The first characters a customer reads out, the hint their dashboard shows, the whole key.
    for (const q of [key.plaintext.slice(0, 'mapshq_sk_'.length + 6), key.hint, key.plaintext])
      expect(await search(q)).toContainEqual(expect.objectContaining({ teamId, matched: 'key', detail: `Checkout form (${key.hint})` }))
    expect(await search('mapshq_sk_zz')).toEqual([])

    const requestId = crypto.randomUUID()
    await db.insertInto('activities').values({ type: 'project.updated', description: 'Renamed', team_id: teamId, request_id: requestId, uuid: crypto.randomUUID() } as never).execute()
    expect(await search(requestId)).toContainEqual(expect.objectContaining({ teamId, matched: 'request', detail: 'project.updated' }))
    expect(await search('   ')).toEqual([])
  })

  it('finds the account of a logged /v1 request by its id, from the request logs in LogHQ (#102)', async () => {
    const asked: URL[] = []
    const loghq = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url)
        asked.push(url)
        const id = url.searchParams.get('request')
        const logs = id === 'client-req-7f3a9c'
          ? [{ id: '1', level: 'warning', message: `GET /v1/suggest 400 in 3.1 ms (team ${teamId}, key 9)`, channel: 'mapshq', timestamp: new Date().toISOString(), request_id: id }]
          : []
        return Response.json({ logs, nextCursor: null })
      },
    })
    const services = config.services as { loghq: Record<string, unknown> }
    const before = { ...services.loghq }
    const search = async (q: string) => await json(await actingAs(staff).get(`/api/admin/customers?q=${encodeURIComponent(q)}`)) as Array<{ teamId: number, matched: string, detail: string }>
    Object.assign(services.loghq, { url: `http://localhost:${loghq.port}`, readKey: 'loghq_read_test', project: 'mapshq-test' })
    try {
      expect(await search('client-req-7f3a9c')).toContainEqual(expect.objectContaining({ teamId, matched: 'request', detail: '/v1/suggest 400' }))
      expect(asked.at(-1)!.pathname).toBe('/api/projects/mapshq-test/logs')
      expect(asked.at(-1)!.searchParams.get('channel')).toBe('mapshq')
      expect((await search('client-req-unknown')).filter(h => h.matched === 'request')).toEqual([])
      // Not a request id's shape: LogHQ is not asked.
      const count = asked.length
      await search('acme geo')
      expect(asked.length).toBe(count)
    }
    finally {
      Object.assign(services.loghq, before)
      loghq.stop(true)
    }
    // LogHQ not connected: nothing is asked, nothing breaks.
    expect((await search('client-req-7f3a9c')).filter(h => h.matched === 'request')).toEqual([])
  })

  it('lists the account\'s recent errors from BugHQ by its team tag (#100)', async () => {
    const asked: URL[] = []
    let answer = 200
    const bughq = Bun.serve({
      port: 0,
      fetch(req) {
        asked.push(new URL(req.url))
        return answer === 200
          ? Response.json({ issues: [{ id: 'iss_7', title: 'TypeError: no street', culprit: '/v1/suggest', error_type: 'TypeError', level: 'error', status: 'unresolved', count: 12, first_seen: null, last_seen: '2026-12-20T10:00:00.000Z' }] })
          : new Response('down', { status: answer })
      },
    })
    const services = config.services as { bughq: Record<string, unknown> }
    const before = { ...services.bughq }
    const errors = async () => (await json(await actingAs(staff).get(`/api/admin/customers/${teamId}`))).errors
    // Not connected: the page says so instead of claiming there are none.
    expect(await errors()).toBeNull()
    const url = `http://localhost:${bughq.port}`
    Object.assign(services.bughq, { url, readKey: 'bughq_read_test', project: 'mapshq-test' })
    try {
      expect(await errors()).toEqual([{ id: 'iss_7', title: 'TypeError: no street', culprit: '/v1/suggest', status: 'unresolved', count: 12, lastSeen: '2026-12-20T10:00:00.000Z', url: `${url}/issue/iss_7` }])
      expect(asked[0]!.pathname).toBe('/api/projects/mapshq-test/issues')
      expect(asked[0]!.searchParams.get('tag')).toBe(`team:${teamId}`)
      expect(asked[0]!.searchParams.get('since')).toBe('30d')
      const { status, html } = await page('admin/customers/[id].stx', { params: { id: String(teamId) } })
      expect(status).toBe(200)
      expect(html).toContain('TypeError: no street')
      expect(html).toContain(`${url}/issue/iss_7`)
      answer = 503
      expect(await errors()).toBeNull()
    }
    finally {
      Object.assign(services.bughq, before)
      bughq.stop(true)
    }
  })

  it('shows the account with the usage the customer sees, and keys by hint only', async () => {
    for (let i = 0; i < 2; i++)
      expect((await http.get('/v1/search', { query: { q: 'pennsylvania' }, headers })).status).toBe(200)
    clearUsageCache()
    const account = await json(await actingAs(staff).get(`/api/admin/customers/${teamId}`))
    expect(account.team).toMatchObject({ id: teamId, name: 'Acme Geocoding Team', suspension: null })
    expect(account.members).toContainEqual(expect.objectContaining({ email: 'dana@acme.test', role: 'owner', undeliverable: null }))
    // An address CommsHQ refused shows on the member, with why (#104).
    await db.updateTable('users').set({ email_undeliverable_at: '2026-12-01 09:00:00', email_undeliverable_reason: 'bounce' } as never).where('email', '=', 'dana@acme.test').execute()
    const refused = await json(await actingAs(staff).get(`/api/admin/customers/${teamId}`))
    expect(refused.members).toContainEqual(expect.objectContaining({ email: 'dana@acme.test', undeliverable: { since: expect.stringMatching(/^2026-12-01T09:00:00/), reason: 'bounce' } }))
    await db.updateTable('users').set({ email_undeliverable_at: null, email_undeliverable_reason: null } as never).where('email', '=', 'dana@acme.test').execute()
    expect(account.billing).toMatchObject({ plan: 'free', status: 'free', allowance: { requests: 3 }, granted: { requests: 0, sessions: 0 } })
    clearUsageCache()
    expect(account.usage.meters).toEqual(JSON.parse(JSON.stringify((await usageReport(teamId)).meters)))
    expect(account.usage.meters.find((m: any) => m.meter === 'requests')).toMatchObject({ used: 2, limit: 3 })
    expect(account.projects[0].keys).toEqual([expect.objectContaining({ id: key.uuid, name: 'Checkout form', kind: 'secret', hint: key.hint, scopes: ['geocode'] })])

    // The daily rows are written on the meter's flush.
    await flushUsage()
    const usage = await json(await actingAs(staff).get(`/api/admin/customers/${teamId}/usage?days=7`))
    expect(usage.days).toHaveLength(7)
    expect(usage.keys[0]).toMatchObject({ id: key.uuid, total: 2 })
    // The answers those calls got, as the customer's overview counts them (#121).
    expect(usage.answers).toMatchObject({ total: 2, errors: 0, serverErrors: 0, errorRate: 0, byStatus: [{ status: 200, count: 2 }], byCountry: [{ country: 'XX', count: 2, errors: 0 }] })
    expect(usage.answers.medianMs).toBeGreaterThanOrEqual(0)
    expect((await actingAs(staff).get('/api/admin/customers/999999')).status).toBe(404)
  })

  it('grants a temporary quota that applies at once and lapses on its date', async () => {
    // Spend the allowance (3 requests on this test's Free plan).
    let status = 200
    for (let i = 0; i < 10 && status !== 429; i++)
      status = (await http.get('/v1/search', { query: { q: 'pennsylvania' }, headers })).status
    expect(status).toBe(429)

    // A reason is required.
    const expiresAt = new Date(Date.now() + 3 * 86_400_000).toISOString()
    expect((await actingAs(staff).post(`/api/admin/customers/${teamId}/grants`, { meter: 'requests', amount: 5, expires_at: expiresAt })).status).toBe(422)
    expect((await actingAs(staff).post(`/api/admin/customers/${teamId}/grants`, { meter: 'requests', amount: 5, expires_at: new Date(Date.now() + 200 * 86_400_000).toISOString(), reason: 'Launch week' })).status).toBe(422)

    const res = await actingAs(staff).post(`/api/admin/customers/${teamId}/grants`, { meter: 'requests', amount: 5, expires_at: expiresAt, reason: 'Launch week traffic, ticket 4411' })
    expect(res.status).toBe(201)
    const grant = await json(res)
    expect((await entitlementsFor(teamId)).allowance.requests).toBe(8)
    expect((await http.get('/v1/search', { query: { q: 'pennsylvania' }, headers })).status).toBe(200)

    // On its date it adds nothing.
    expect((await activeGrants(teamId, new Date(Date.parse(expiresAt) + 1000))).requests).toBe(0)

    const revoked = await actingAs(staff).post(`/api/admin/customers/${teamId}/grants/${grant.id}/revoke`, { reason: 'Traffic back to normal' })
    expect(revoked.status).toBe(200)
    expect((await entitlementsFor(teamId)).allowance.requests).toBe(3)
    expect((await http.get('/v1/search', { query: { q: 'pennsylvania' }, headers })).status).toBe(429)
  })

  it('suspends and restores API access through the key check, with a reason other staff see and the customer does not', async () => {
    expect((await actingAs(staff).post(`/api/admin/customers/${teamId}/unsuspend`, { reason: 'Not suspended yet' })).status).toBe(409)
    expect((await actingAs(staff).post(`/api/admin/customers/${teamId}/suspend`, {})).status).toBe(422)
    expect((await actingAs(staff).post(`/api/admin/customers/${teamId}/suspend`, { reason: 'Card testing from this key, see abuse 88' })).status).toBe(200)
    clearTeamSuspensionCache()
    expect((await teamSuspension(teamId))!.reason).toContain(config.mapshq.support.email)
    const refused = await http.get('/v1/search', { query: { q: 'pennsylvania' }, headers })
    expect(refused.status).toBe(403)
    expect((await refused.json() as { code: string }).code).toBe('team_suspended')

    expect((await actingAs(staff).post(`/api/admin/customers/${teamId}/unsuspend`, { reason: 'Customer rotated the key' })).status).toBe(200)
    clearTeamSuspensionCache()
    expect(await teamSuspension(teamId)).toBeNull()

    const account = await json(await actingAs(staff).get(`/api/admin/customers/${teamId}`))
    const types = account.support.map((s: any) => s.type)
    expect(types).toEqual(expect.arrayContaining(['support.quota_granted', 'support.quota_revoked', 'support.suspended', 'support.unsuspended']))
    for (const entry of account.support) {
      expect(entry.reason).toBeTruthy()
      expect(entry.actor.id).toBe(staff.id)
    }
    expect(account.grants[0]).toMatchObject({ amount: 5, active: false, grantedBy: { id: staff.id } })
    // Support notes are ours: the customer's audit log does not list them.
    const theirs = await listAuditLog(teamId, {})
    expect(theirs.data.some(e => e.action.startsWith('support.'))).toBe(false)
  })

  it('extends a trial on the Stripe subscription', async () => {
    const providerId = 'sub_trial_acme'
    stripeFake.subscriptions.set(providerId, { id: providerId, object: 'subscription', status: 'trialing', trial_end: Math.floor(Date.now() / 1000) + 86_400, items: { object: 'list', data: [] }, metadata: {} })
    await db.insertInto('subscriptions').values({ type: 'default', plan: 'mapshq_pro_monthly', provider_id: providerId, provider_status: 'trialing', unit_price: 0, provider_type: 'stripe', owner_type: 'team', owner_id: String(teamId), trial_ends_at: new Date(Date.now() + 86_400_000).toISOString() } as never).execute()
    invalidateEntitlements()

    const until = new Date(Date.now() + 14 * 86_400_000)
    const res = await actingAs(staff).post(`/api/admin/customers/${teamId}/trial`, { until: until.toISOString(), reason: 'Evaluation needs another sprint' })
    expect(res.status).toBe(200)
    expect(stripeFake.subscriptions.get(providerId)!.trial_end).toBe(Math.floor(until.getTime() / 1000))
    const row = await db.selectFrom('subscriptions').select(['trial_ends_at']).where('provider_id', '=', providerId).executeTakeFirst() as { trial_ends_at: string }
    expect(new Date(row.trial_ends_at).getTime()).toBe(until.getTime())
    expect((await actingAs(staff).post(`/api/admin/customers/${teamId}/trial`, { until: new Date(Date.now() - 1000).toISOString(), reason: 'In the past' })).status).toBe(422)
    await db.deleteFrom('subscriptions').where('provider_id', '=', providerId).execute()
    invalidateEntitlements()
  })

  it('revokes a key at the customer\'s request, in their own log as well', async () => {
    expect((await actingAs(staff).post(`/api/admin/customers/${teamId}/keys/${crypto.randomUUID()}/revoke`, { reason: 'Wrong key' })).status).toBe(404)
    const res = await actingAs(staff).post(`/api/admin/customers/${teamId}/keys/${key.uuid}/revoke`, { reason: 'Customer posted it on GitHub, ticket 4420' })
    expect(res.status).toBe(200)
    const row = await db.selectFrom('api_keys').select(['revoked_at']).where('uuid', '=', key.uuid).executeTakeFirst() as { revoked_at: string | null }
    expect(row.revoked_at).not.toBeNull()
    const theirs = await listAuditLog(teamId, {})
    expect(theirs.data).toContainEqual(expect.objectContaining({ action: 'api_key.revoked' }))
  })

  it('lists accounts over quota, failing to pay, or suspended', async () => {
    const other = await testProject('Overdue Maps')
    await db.insertInto('subscriptions').values({ type: 'default', plan: 'mapshq_pro_monthly', provider_id: 'sub_overdue', provider_status: 'past_due', unit_price: 0, provider_type: 'stripe', owner_type: 'team', owner_id: String(other.teamId) } as never).execute()
    await actingAs(staff).post(`/api/admin/customers/${other.teamId}/suspend`, { reason: 'Dunning ran out' })
    await flushUsage()
    clearUsageCache()
    const list = await json(await actingAs(staff).get('/api/admin/attention'))
    expect(list.overQuota).toContainEqual(expect.objectContaining({ teamId, meter: 'requests', limit: 3 }))
    expect(list.failedPayment).toContainEqual(expect.objectContaining({ teamId: other.teamId, status: 'past_due', name: 'Overdue Maps Team' }))
    expect(list.suspended).toContainEqual(expect.objectContaining({ teamId: other.teamId, reason: expect.stringContaining('support@mapshq.org') }))
  })

  it('never returns a secret: no key, key hash or password in any admin response', async () => {
    const paths = [`/api/admin/customers/${teamId}`, `/api/admin/customers/${teamId}/usage`, '/api/admin/attention', '/api/admin/customers?q=acme', `/api/admin/customers?q=${encodeURIComponent(key.plaintext)}`, '/api/admin/customers?q=dana']
    for (const path of paths) {
      const body = await (await actingAs(staff).get(path)).text()
      for (const secret of secrets)
        expect(body.includes(secret)).toBe(false)
      expect(body).not.toContain('key_hash')
      expect(body).not.toContain('password')
    }
  })

  it('renders the customer pages behind the staff gate, keys by hint only', async () => {
    for (const view of ['admin/customers/index.stx', 'admin/customers/[id].stx'])
      expect(await Bun.file(resolve('resources/views', view)).text()).toContain(`definePageMeta({ middleware: ['auth', 'can:access-admin'] })`)

    const found = await page('admin/customers/index.stx', { query: { q: 'dana@acme' } })
    expect(found.html).toContain(`href="/admin/customers/${teamId}"`)
    expect(found.html).toContain('dana@acme.test')
    expect(found.html).toContain('data-admin="failed-payment"')
    expect((await page('admin/customers/index.stx', { query: { q: 'no-such-customer-anywhere' } })).html).toContain('data-admin="no-results"')

    const { status, html } = await page('admin/customers/[id].stx', { params: { id: String(teamId) } })
    expect(status).toBe(200)
    expect(html).toContain('Acme Geocoding Team')
    expect(html).toContain(key.hint)
    expect(html).toContain('data-meter="requests"')
    expect(html).toContain('data-type="support.suspended"')
    expect(html).toContain('data-admin="grant-form"')
    // Units by day and endpoint: today's row, with the calls the tests above made.
    const daily = html.slice(html.indexOf('data-admin="usage-days"'), html.indexOf('data-admin="usage-keys"'))
    expect(daily).toContain(new Date().toISOString().slice(0, 10))
    expect(daily).toMatch(/<th[^>]*>\s*geocode_requests\s*<\/th>/)
    const answers = html.slice(html.indexOf('data-admin="answers"'))
    expect(answers).toContain('data-admin="statuses"')
    expect(answers).toContain('data-admin="countries"')
    expect(answers).toMatch(/>200<\/td>/)
    expect(answers).toContain('Unknown')
    for (const secret of secrets)
      expect(html.includes(secret)).toBe(false)
    expect((await page('admin/customers/[id].stx', { params: { id: '999999' } })).status).toBe(404)
  })
})
