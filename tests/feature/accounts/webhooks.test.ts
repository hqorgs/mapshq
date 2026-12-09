import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { bootAppListeners, dispatch } from '@stacksjs/events'
import { configureWebhooks, deliverWebhook, resetWebhooks } from '@stacksjs/notifications/webhooks'
import { invalidateEntitlements } from '@stacksjs/payments'
import { verifySignedWebhook } from '@stacksjs/security'
import { actingAs, emailsTo, mailFake, restoreMail } from '@stacksjs/testing'
import { sendUsageNotices } from '../../../app/Billing/notices'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import Project from '../../../app/Models/Project'
import { freshBillingState } from '../../fixtures/billing'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * Customer webhooks (#86): a team registers endpoints, and MapsHQ's own events
 * - keys rotated and revoked, usage notices, the allowance used up, plan and
 * payment changes - reach them signed, retried, logged, and switched off
 * after too many failures, with the team's owners and admins told. A loopback
 * receiver stands in for the customer: loopback and plain HTTP are allowed
 * for this file only, and the SSRF test runs with the production checks.
 */

type Role = 'owner' | 'admin' | 'billing' | 'member' | 'viewer'
type Plan = { key: string, limits: Record<string, number | null> }
const plan = (key: string): Plan => (config.saas as unknown as { plans: Plan[] }).plans.find(p => p.key === key)!

interface Received { path: string, body: string, headers: Headers }
const received: Received[] = []
let failing = new Set<string>()
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname
    received.push({ path, body: await req.text(), headers: req.headers })
    return failing.has(path) ? new Response('down', { status: 503 }) : new Response('ok')
  },
})
const base = `http://127.0.0.1:${server.port}`
const queued: string[] = []

/** Wait for listeners, which run after the response, to queue `count` attempts. */
async function queuedAtLeast(count: number): Promise<void> {
  for (let i = 0; i < 100 && queued.length < count; i++)
    await Bun.sleep(10)
  expect(queued.length).toBeGreaterThanOrEqual(count)
}

/** Run every queued attempt, as the worker would; retries are queued again and run too. */
async function drain(): Promise<void> {
  while (queued.length > 0)
    await deliverWebhook(queued.shift()!)
}

let seq = 0
async function teamWith(roles: Role[]): Promise<{ id: number, people: Record<Role, any> }> {
  seq += 1
  const team = await Team.create({ name: `Hooks Co ${seq}` })
  const people = {} as Record<Role, any>
  for (const role of roles) {
    people[role] = await User.create({ name: `${role} ${seq}`, email: `${role}${seq}@hooks.test`, password: 'correct horse battery staple' })
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(people[role].id)).execute()
    await TeamMember.create({ team_id: team.id, user_id: people[role].id, role, status: 'active' })
  }
  await recordTermsAcceptance(team.id, currentTermsVersion())
  invalidateEntitlements({ type: 'team', id: team.id })
  return { id: Number(team.id), people }
}

const body = (r: Received) => JSON.parse(r.body) as { id: string, type: string, created: number, data: Record<string, any> }

describe('customer webhooks (#86)', () => {
  let acme: Awaited<ReturnType<typeof teamWith>>
  let other: Awaited<ReturnType<typeof teamWith>>
  let freeLimits: Record<string, number | null>

  beforeAll(async () => {
    await freshBillingState('webhooks-sample')
    freeLimits = { ...plan('free').limits }
    await bootAppListeners({ base: process.cwd() })
    acme = await teamWith(['owner', 'admin', 'billing', 'member', 'viewer'])
    other = await teamWith(['owner'])
  }, 60_000)

  beforeEach(() => {
    mailFake()
    received.length = 0
    queued.length = 0
    failing = new Set()
    configureWebhooks({
      enqueue: async (id) => { queued.push(id) },
      outbound: { allowPrivate: true, allowHttp: true },
      disableAfterFailures: 30,
    })
  })

  afterAll(() => {
    Object.assign(plan('free').limits, freeLimits)
    invalidateEntitlements()
    resetWebhooks()
    restoreMail()
    server.stop(true)
  })

  it('lists the events an endpoint may subscribe to', async () => {
    const { data } = await (await actingAs(acme.people.member).get('/api/webhooks/events')).json() as { data: Array<{ name: string }> }
    expect(data.map(e => e.name)).toEqual(['apikey.rotated', 'apikey.revoked', 'apikey.rate_limited', 'usage.threshold_reached', 'quota.exceeded', 'subscription.updated', 'payment.failed', 'batch.completed', 'batch.failed', 'geofence.entered', 'geofence.exited'])
  })

  it('lets owners, admins and members manage endpoints, and not billing members or viewers', async () => {
    for (const role of ['viewer', 'billing'] as const) {
      expect((await actingAs(acme.people[role]).get('/api/webhooks')).status).toBe(403)
      expect((await actingAs(acme.people[role]).post('/api/webhooks', { url: `${base}/nope`, events: ['*'] })).status).toBe(403)
    }
    const created = await actingAs(acme.people.member).post('/api/webhooks', { url: `${base}/member`, events: ['apikey.revoked'] })
    expect(created.status).toBe(201)
    const { data } = await created.json() as { data: Record<string, any> }
    await actingAs(acme.people.member).delete(`/api/webhooks/${data.id}`)
  })

  it('shows the signing secret once, and refuses unknown events', async () => {
    const created = await actingAs(acme.people.admin).post('/api/webhooks', { url: `${base}/once`, events: ['apikey.rotated', 'apikey.revoked'] })
    const { data } = await created.json() as { data: Record<string, any> }
    expect(data).toMatchObject({ url: `${base}/once`, events: ['apikey.rotated', 'apikey.revoked'], status: 'active', failure_count: 0 })
    expect(data.secret).toMatch(/^whsec_/)

    const list = await (await actingAs(acme.people.admin).get('/api/webhooks')).json() as { data: Array<Record<string, any>> }
    expect(list.data.find(e => e.id === data.id)).toBeTruthy()
    expect(JSON.stringify(list)).not.toContain(data.secret)

    expect((await actingAs(acme.people.admin).post('/api/webhooks', { url: `${base}/typo`, events: ['apikey.rotate'] })).status).toBe(422)
    expect((await actingAs(acme.people.admin).post('/api/webhooks', { url: `${base}/none`, events: [] })).status).toBe(422)
    await actingAs(acme.people.admin).delete(`/api/webhooks/${data.id}`)
  })

  it('refuses endpoints on private addresses and plain HTTP with the production checks', async () => {
    configureWebhooks({ outbound: {} })
    for (const url of [`${base}/hook`, 'https://127.0.0.1/hook', 'https://10.0.0.8/hook', 'https://169.254.169.254/latest/meta-data', 'https://localhost/hook', 'ftp://example.com/hook'])
      expect((await actingAs(acme.people.owner).post('/api/webhooks', { url, events: ['*'] })).status).toBe(422)
  })

  it('caps how many endpoints a team registers', async () => {
    const max = config.mapshq.webhooks.maxEndpointsPerTeam
    const ids: string[] = []
    for (let i = 0; i < max; i++)
      ids.push(((await (await actingAs(other.people.owner).post('/api/webhooks', { url: `${base}/cap${i}`, events: ['*'] })).json()) as { data: { id: string } }).data.id)
    expect((await actingAs(other.people.owner).post('/api/webhooks', { url: `${base}/over`, events: ['*'] })).status).toBe(409)
    for (const id of ids)
      expect((await actingAs(other.people.owner).delete(`/api/webhooks/${id}`)).status).toBe(204)
  })

  it('signs a rotated key\'s event with the endpoint\'s secret, and the receiver can verify it', async () => {
    const { data: endpoint } = await (await actingAs(acme.people.owner).post('/api/webhooks', { url: `${base}/keys`, events: ['apikey.rotated', 'apikey.revoked'] })).json() as { data: Record<string, any> }
    const project = await Project.create({ team_id: acme.id, name: 'Checkout', slug: `checkout-${seq}` }) as unknown as { uuid: string }
    const { data: key } = await (await actingAs(acme.people.owner).post(`/api/projects/${project.uuid}/keys`, { name: 'Server', kind: 'secret' })).json() as { data: Record<string, any> }

    expect((await actingAs(acme.people.owner).post(`/api/projects/${project.uuid}/keys/${key.id}/rotate`)).status).toBe(201)
    await queuedAtLeast(1)
    await drain()
    const [rotated] = received.filter(r => r.path === '/keys')
    expect(rotated!.headers.get('x-webhook-event')).toBe('apikey.rotated')
    expect(verifySignedWebhook(endpoint.secret, rotated!.headers.get('x-signature')!, rotated!.body)).toBe(true)
    expect(() => verifySignedWebhook('whsec_wrong', rotated!.headers.get('x-signature')!, rotated!.body)).toThrow()
    const event = body(rotated!)
    expect(event).toMatchObject({ type: 'apikey.rotated', id: rotated!.headers.get('x-webhook-id') })
    expect(event.data).toMatchObject({ api_version: 'v1', team_id: acme.id, project: project.uuid, key: key.id })
    expect(event.data.successor).toBeTruthy()
    expect(Date.parse(event.data.previous_key_valid_until)).toBeGreaterThan(Date.now())
    expect(rotated!.body).not.toContain(key.key)

    // The successor is revoked: one apikey.revoked event.
    received.length = 0
    expect((await actingAs(acme.people.owner).post(`/api/projects/${project.uuid}/keys/${event.data.successor}/revoke`)).status).toBe(200)
    await queuedAtLeast(1)
    await drain()
    expect(received.map(r => body(r).type)).toEqual(['apikey.revoked'])
    expect(body(received[0]!).data).toMatchObject({ key: event.data.successor, name: 'Server', kind: 'secret' })
    await actingAs(acme.people.owner).delete(`/api/webhooks/${endpoint.id}`)
  })

  it('sends the usage notice and the allowance used up to a Free team, once per period', async () => {
    Object.assign(plan('free').limits, { sessions: 100, requests: 100 })
    invalidateEntitlements()
    const free = await teamWith(['owner'])
    await actingAs(free.people.owner).post('/api/webhooks', { url: `${base}/usage`, events: ['usage.threshold_reached', 'quota.exceeded'] })
    const period = new Date().toISOString().slice(0, 7)
    await db.insertInto('usage_counters').values({ owner: String(free.id), meter: 'requests', period, used: 100 } as never).execute()

    await sendUsageNotices()
    await queuedAtLeast(2)
    await drain()
    const events = received.filter(r => r.path === '/usage').map(body)
    expect(events.map(e => e.type).sort()).toEqual(['quota.exceeded', 'usage.threshold_reached'])
    expect(events.find(e => e.type === 'quota.exceeded')!.data).toMatchObject({ team_id: free.id, meter: 'requests', period, used: 100, limit: 100 })
    expect(Date.parse(events.find(e => e.type === 'quota.exceeded')!.data.resets_at)).toBeGreaterThan(Date.now())
    expect(events.find(e => e.type === 'usage.threshold_reached')!.data).toMatchObject({ meter: 'requests', threshold: 100 })

    // A second scan sends nothing new.
    await sendUsageNotices()
    await Bun.sleep(50)
    expect(queued).toHaveLength(0)
  })

  it('sends plan and payment changes, and a repeated Stripe change only once', async () => {
    const { data: endpoint } = await (await actingAs(acme.people.owner).post('/api/webhooks', { url: `${base}/billing`, events: ['subscription.updated', 'payment.failed'] })).json() as { data: Record<string, any> }
    const change = { teamId: acme.id, subscription: 'sub_hooks', status: 'active', plan: 'pro' as const, previousStatus: null, previousPlan: 'free' as const, endsAt: null }
    dispatch('subscription:updated', change)
    dispatch('subscription:updated', change)
    dispatch('payment:failed', { teamId: acme.id, subscription: 'sub_hooks', attempt: 1, nextAttempt: '2027-01-02T00:00:00.000Z' })
    await queuedAtLeast(2)
    await Bun.sleep(50)
    await drain()
    const events = received.filter(r => r.path === '/billing').map(body)
    expect(events.map(e => e.type).sort()).toEqual(['payment.failed', 'subscription.updated'])
    expect(events.find(e => e.type === 'subscription.updated')!.data).toMatchObject({ plan: 'pro', previous_plan: 'free', status: 'active' })
    expect(events.find(e => e.type === 'payment.failed')!.data).toMatchObject({ attempt: 1, next_attempt: '2027-01-02T00:00:00.000Z' })
    await actingAs(acme.people.owner).delete(`/api/webhooks/${endpoint.id}`)
  })

  it('retries a failing receiver, logs every attempt, and redelivers under the same id', async () => {
    const { data: endpoint } = await (await actingAs(acme.people.owner).post('/api/webhooks', { url: `${base}/flaky`, events: ['*'] })).json() as { data: Record<string, any> }
    failing.add('/flaky')
    const test = await actingAs(acme.people.owner).post(`/api/webhooks/${endpoint.id}/test`)
    expect(test.status).toBe(202)
    expect(((await test.json()) as { data: Record<string, any> }).data).toMatchObject({ event: 'webhook.test', attempt: 1, status: 'pending' })
    await deliverWebhook(queued.shift()!)
    failing.delete('/flaky')
    await deliverWebhook(queued.shift()!)

    const log = await (await actingAs(acme.people.owner).get(`/api/webhooks/${endpoint.id}/deliveries`)).json() as { data: Array<Record<string, any>> }
    expect(log.data.map(d => [d.attempt, d.status, d.status_code])).toEqual([[2, 'succeeded', 200], [1, 'failed', 503]])
    expect(log.data[1]!.response_excerpt).toBe('down')
    expect(log.data[0]!.message_id).toBe(log.data[1]!.message_id)
    expect(received.map(r => r.headers.get('x-webhook-attempt'))).toEqual(['1', '2'])

    const again = await actingAs(acme.people.owner).post(`/api/webhooks/${endpoint.id}/deliveries/${log.data[0]!.id}/redeliver`)
    expect(again.status).toBe(202)
    await drain()
    expect(received.at(-1)!.headers.get('x-webhook-id')).toBe(log.data[0]!.message_id)
    expect(received.at(-1)!.body).toBe(received[0]!.body)
    expect((await actingAs(acme.people.owner).get(`/api/webhooks/${endpoint.id}/deliveries?limit=0`)).status).toBe(422)
    await actingAs(acme.people.owner).delete(`/api/webhooks/${endpoint.id}`)
  })

  it('switches an endpoint off after too many failures, tells owners and admins, and files it', async () => {
    configureWebhooks({ disableAfterFailures: 2 })
    const { data: endpoint } = await (await actingAs(acme.people.member).post('/api/webhooks', { url: `${base}/dead`, events: ['*'] })).json() as { data: Record<string, any> }
    failing.add('/dead')
    await actingAs(acme.people.member).post(`/api/webhooks/${endpoint.id}/test`)
    await drain()

    const [listed] = ((await (await actingAs(acme.people.member).get('/api/webhooks')).json()) as { data: Array<Record<string, any>> }).data.filter(e => e.id === endpoint.id)
    expect(listed).toMatchObject({ status: 'disabled', failure_count: 2 })
    expect(listed!.disabled_reason).toContain('2 failed deliveries')
    expect(emailsTo(acme.people.owner.email)).toHaveLength(1)
    expect(emailsTo(acme.people.admin.email)).toHaveLength(1)
    expect(emailsTo(acme.people.member.email)).toHaveLength(0)
    expect(emailsTo(acme.people.billing.email)).toHaveLength(0)
    const audit = await db.selectFrom('activities').select(['type']).where('team_id', '=', acme.id).where('type', '=', 'webhook.auto_disabled').execute()
    expect(audit).toHaveLength(1)

    // Switched off: no test events or redeliveries until it is switched back on.
    expect((await actingAs(acme.people.member).post(`/api/webhooks/${endpoint.id}/test`)).status).toBe(409)
    failing.delete('/dead')
    const enabled = await actingAs(acme.people.member).patch(`/api/webhooks/${endpoint.id}`, { enabled: true })
    expect(((await enabled.json()) as { data: Record<string, any> }).data).toMatchObject({ status: 'active', failure_count: 0, disabled_at: null })
    expect((await actingAs(acme.people.member).post(`/api/webhooks/${endpoint.id}/test`)).status).toBe(202)
    await actingAs(acme.people.member).delete(`/api/webhooks/${endpoint.id}`)
  })

  it('changes, rotates and deletes an endpoint, and an attempt already queued for it stops', async () => {
    const { data: endpoint } = await (await actingAs(acme.people.owner).post('/api/webhooks', { url: `${base}/change`, events: ['apikey.rotated'] })).json() as { data: Record<string, any> }
    const changed = await actingAs(acme.people.owner).patch(`/api/webhooks/${endpoint.id}`, { url: `${base}/changed`, events: ['payment.failed'] })
    expect(((await changed.json()) as { data: Record<string, any> }).data).toMatchObject({ url: `${base}/changed`, events: ['payment.failed'] })
    expect((await actingAs(acme.people.owner).patch(`/api/webhooks/${endpoint.id}`, { enabled: 'yes' })).status).toBe(422)
    expect((await actingAs(acme.people.owner).patch(`/api/webhooks/${endpoint.id}`, {})).status).toBe(422)

    const rotated = await actingAs(acme.people.owner).post(`/api/webhooks/${endpoint.id}/rotate-secret`, { overlap_seconds: 3600 })
    const { data: secret } = await rotated.json() as { data: Record<string, any> }
    expect(secret.secret).not.toBe(endpoint.secret)
    // During the overlap a delivery verifies with either secret.
    await actingAs(acme.people.owner).post(`/api/webhooks/${endpoint.id}/test`)
    await drain()
    const signed = received.at(-1)!
    expect(verifySignedWebhook(endpoint.secret, signed.headers.get('x-signature')!, signed.body)).toBe(true)
    expect(verifySignedWebhook(secret.secret, signed.headers.get('x-signature')!, signed.body)).toBe(true)
    expect((await actingAs(acme.people.owner).post(`/api/webhooks/${endpoint.id}/rotate-secret`, { overlap_seconds: 9_999_999 })).status).toBe(422)

    const types = (await db.selectFrom('activities').select(['type']).where('team_id', '=', acme.id).where('type', 'like', 'webhook.%').execute() as Array<{ type: string }>).map(r => r.type)
    expect(types).toEqual(expect.arrayContaining(['webhook.created', 'webhook.updated', 'webhook.secret_rotated', 'webhook.enabled']))

    received.length = 0
    await actingAs(acme.people.owner).post(`/api/webhooks/${endpoint.id}/test`)
    expect((await actingAs(acme.people.owner).delete(`/api/webhooks/${endpoint.id}`)).status).toBe(204)
    await drain()
    expect(received).toHaveLength(0)
    expect((await actingAs(acme.people.owner).get(`/api/webhooks/${endpoint.id}/deliveries`)).status).toBe(404)
  })

  it('never shows or changes another team\'s endpoints', async () => {
    const { data: theirs } = await (await actingAs(other.people.owner).post('/api/webhooks', { url: `${base}/theirs`, events: ['*'] })).json() as { data: Record<string, any> }
    await actingAs(other.people.owner).post(`/api/webhooks/${theirs.id}/test`)
    const [delivery] = ((await (await actingAs(other.people.owner).get(`/api/webhooks/${theirs.id}/deliveries`)).json()) as { data: Array<Record<string, any>> }).data

    const mine = await (await actingAs(acme.people.owner).get('/api/webhooks')).json() as { data: Array<Record<string, any>> }
    expect(mine.data.map(e => e.id)).not.toContain(theirs.id)
    for (const [method, path, payload] of [
      ['patch', `/api/webhooks/${theirs.id}`, { enabled: false }],
      ['delete', `/api/webhooks/${theirs.id}`, {}],
      ['post', `/api/webhooks/${theirs.id}/rotate-secret`, {}],
      ['post', `/api/webhooks/${theirs.id}/test`, {}],
      ['get', `/api/webhooks/${theirs.id}/deliveries`, undefined],
      ['post', `/api/webhooks/${theirs.id}/deliveries/${delivery!.id}/redeliver`, {}],
    ] as const)
      expect((await (actingAs(acme.people.owner) as any)[method](path, payload)).status).toBe(404)

    // A delivery of theirs under an endpoint of ours is not found either.
    const { data: ours } = await (await actingAs(acme.people.owner).post('/api/webhooks', { url: `${base}/ours`, events: ['*'] })).json() as { data: Record<string, any> }
    expect((await actingAs(acme.people.owner).post(`/api/webhooks/${ours.id}/deliveries/${delivery!.id}/redeliver`)).status).toBe(404)

    const still = ((await (await actingAs(other.people.owner).get('/api/webhooks')).json()) as { data: Array<Record<string, any>> }).data.find(e => e.id === theirs.id)
    expect(still).toMatchObject({ status: 'active' })
  })
})
