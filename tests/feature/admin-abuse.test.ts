import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey, revokeApiKey, suspendApiKey, verifyApiKeyValue } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { actingAs, emailsTo, http, mailFake, restoreMail } from '@stacksjs/testing'
import { resolve } from 'node:path'
import { abuseDetected } from '../../app/Notifications/AbuseDetected'
import { clearReview, clearThrottle, isKeyThrottledNow, throttleKeyFor } from '../../app/Security/abuse'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

/**
 * Abuse review (#127, after #67). The enumeration detector suspends and
 * throttles keys on its own; staff decide at /admin/abuse whether it was
 * right, without database access. Reinstating lifts the suspension and the
 * throttle and tells the account owners; each decision needs a reason and is
 * filed on the account. Nothing the page or its endpoints return carries a
 * key's value or hash.
 */

async function person(email: string): Promise<{ id: number }> {
  const user = await User.create({ name: email.split('@')[0], email, password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  return { id: Number(user.id) }
}

async function page(view: string): Promise<string> {
  return await renderTemplate(resolve('resources/views', view), { options: await loadStxConfig(), context: { params: {}, query: {} } })
}

const json = async (res: Response) => (await res.json() as { data: any }).data

interface Key { id: number, uuid: string, hint: string, plaintext: string }

describe('admin: abuse review (#127)', () => {
  let staff: { id: number }
  let owner: { id: number }
  let teamId: number
  let projectId: number
  const secrets: string[] = []
  const made: number[] = []

  async function key(name: string): Promise<Key> {
    const created = await createApiKey({ owner: { type: 'Project', id: projectId }, name, kind: 'secret', scopes: ['geocode'] })
    const row = await db.selectFrom('api_keys').select(['key_hash']).where('id', '=', created.key.id).executeTakeFirst() as { key_hash: string }
    secrets.push(created.plaintext, created.plaintext.slice(-12), row.key_hash)
    made.push(created.key.id)
    return { id: created.key.id, uuid: String(created.key.uuid), hint: created.key.hint, plaintext: created.plaintext }
  }

  /** What the detector leaves behind when it suspends a key: the window, the throttle, the suspension. */
  async function suspendedByDetector(k: Key): Promise<void> {
    const stamp = new Date().toISOString()
    await db.insertInto('abuse_signals').values({
      api_key_id: k.id,
      team_id: teamId,
      window_start: new Date(Date.now() - 15 * 60_000).toISOString(),
      requests: 1840,
      score: 0.93,
      breakdown: JSON.stringify({ signals: { distinctPrefixes: 0.97, prefixSequence: 0.88, houseNumberWalk: 0, proximitySweep: 0.1, noSession: 0.6 }, counts: { requests: 1840 } }),
      action: 'suspended',
      created_at: stamp,
      updated_at: stamp,
    } as never).execute()
    await throttleKeyFor(k.id)
    await suspendApiKey(k.id)
  }

  const reinstate = (k: Key, body: Record<string, unknown>) => actingAs(staff).post(`/api/admin/abuse/keys/${k.uuid}/reinstate`, body)
  const unthrottle = (k: Key, body: Record<string, unknown>) => actingAs(staff).post(`/api/admin/abuse/keys/${k.uuid}/unthrottle`, body)

  beforeAll(async () => {
    await freshBillingState('admin-abuse-sample')
    staff = await person('trust@mapshq.org')
    owner = await person('lee@harvest.test')
    ;({ teamId, projectId } = await testProject('Harvest Co'))
    await TeamMember.create({ team_id: teamId, user_id: owner.id, role: 'owner', status: 'active' })
    const users = await db.selectFrom('users').select(['password']).execute() as Array<{ password: string }>
    secrets.push(...users.map(u => u.password).filter(Boolean))
  }, 60_000)

  beforeEach(() => {
    resetThrottle()
    mailFake()
  })

  afterAll(async () => {
    restoreMail()
    // Key ids restart with the next file's database; the throttle and review marks live in the cache.
    for (const id of made) {
      await clearThrottle(id)
      await clearReview(id)
    }
  })

  it('refuses everyone but verified staff', async () => {
    const k = await key('Refusal check')
    expect((await http.get('/api/admin/abuse')).status).toBe(401)
    expect((await actingAs(owner).get('/api/admin/abuse')).status).toBe(403)
    expect((await actingAs(staff).get('/api/admin/abuse')).status).toBe(200)
    expect((await actingAs(owner).post(`/api/admin/abuse/keys/${k.uuid}/reinstate`, { reason: 'Let me back in' })).status).toBe(403)
    expect((await actingAs(owner).post(`/api/admin/abuse/keys/${k.uuid}/unthrottle`, { reason: 'Let me back in' })).status).toBe(403)
  })

  it('queues a suspended key with the window that led to it, in words, and no secret', async () => {
    const k = await key('Bulk importer')
    await suspendedByDetector(k)

    const res = await actingAs(staff).get('/api/admin/abuse')
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.text()
    const queue = JSON.parse(body).data
    const entry = queue.suspended.find((s: any) => s.id === k.uuid)
    expect(entry).toMatchObject({ name: 'Bulk importer', hint: k.hint, kind: 'secret', suspended: true, revoked: false, throttled: true, team: { id: teamId, name: 'Harvest Co Team' }, project: { name: 'Harvest Co' } })
    expect(entry.suspendedAt).toBeTruthy()
    expect(entry.latest).toMatchObject({ requests: 1840, score: 0.93, action: 'suspended' })
    expect(entry.latest.reasons[0]).toBe('most requests began with a prefix not seen before')
    expect(entry.latest.reasons).toContain('suggest calls carried no session and nothing was retrieved')
    expect(entry.latest.reasons).toHaveLength(3)
    expect(queue.windows).toContainEqual(expect.objectContaining({ action: 'suspended', key: expect.objectContaining({ id: k.uuid, suspended: true }) }))

    const html = await page('admin/abuse.stx')
    expect(html).toContain('Bulk importer')
    expect(html).toContain(k.hint)
    expect(html).toContain(`/api/admin/abuse/keys/${k.uuid}/reinstate`)
    expect(html).toContain(`/admin/customers/${teamId}#abuse`)
    for (const secret of secrets) {
      expect(body).not.toContain(secret)
      expect(html).not.toContain(secret)
    }
  })

  it('reinstates a key with a reason: accepted again, unthrottled, the owner told, the decision filed', async () => {
    const k = await key('Address cleanup')
    await suspendedByDetector(k)
    expect(await verifyApiKeyValue(k.plaintext)).toMatchObject({ ok: false, reason: 'suspended' })

    expect((await reinstate(k, {})).status).toBe(422)
    expect((await reinstate(k, { reason: 'ok' })).status).toBe(422)
    expect((await actingAs(staff).post(`/api/admin/abuse/keys/${crypto.randomUUID()}/reinstate`, { reason: 'Customer explained' })).status).toBe(404)
    expect(emailsTo('lee@harvest.test')).toHaveLength(0)

    const res = await reinstate(k, { reason: 'They replayed last year\'s orders to clean their CRM' })
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ reinstated: true })
    expect(await verifyApiKeyValue(k.plaintext)).toMatchObject({ ok: true })
    expect(await isKeyThrottledNow(k.id)).toBe(false)

    const mail = emailsTo('lee@harvest.test')
    expect(mail).toHaveLength(1)
    expect(String(mail[0]!.subject)).toContain('"Address cleanup" works again')

    const queue = await json(await actingAs(staff).get('/api/admin/abuse'))
    expect(queue.suspended.map((s: any) => s.id)).not.toContain(k.uuid)
    expect(queue.decisions[0]).toMatchObject({ type: 'support.key_reinstated', reason: 'They replayed last year\'s orders to clean their CRM', actor: { id: staff.id }, properties: { key: k.uuid } })
    expect(queue.decisions[0].description).toBe(`Reinstated the key Address cleanup (${k.hint}) after abuse review`)

    // On the account page too, beside the abuse flags.
    const account = await json(await actingAs(staff).get(`/api/admin/customers/${teamId}`))
    expect(account.support).toContainEqual(expect.objectContaining({ type: 'support.key_reinstated' }))
    // Not in the customer's own audit log.
    expect(await db.selectFrom('activities').select('id').where('type', '=', 'support.key_reinstated').where('team_id', '=', teamId).execute()).toEqual([])

    expect((await reinstate(k, { reason: 'Again' })).status).toBe(409)
  })

  it('will not reinstate a revoked key', async () => {
    const k = await key('Revoked importer')
    await suspendedByDetector(k)
    await revokeApiKey(k.id)
    const res = await reinstate(k, { reason: 'Customer asked' })
    expect(res.status).toBe(409)
    expect(await verifyApiKeyValue(k.plaintext)).toMatchObject({ ok: false, reason: 'revoked' })
    await clearThrottle(k.id)
  })

  it('lifts a throttle early, with a reason, and offers it only while the key is throttled', async () => {
    const k = await key('Store locator')
    const stamp = new Date().toISOString()
    await db.insertInto('abuse_signals').values({ api_key_id: k.id, team_id: teamId, window_start: new Date(Date.now() - 30 * 60_000).toISOString(), requests: 900, score: 0.81, breakdown: JSON.stringify({ signals: { proximitySweep: 0.9 }, counts: {} }), action: 'throttled', created_at: stamp, updated_at: stamp } as never).execute()

    expect((await unthrottle(k, { reason: 'Not throttled yet' })).status).toBe(409)
    await throttleKeyFor(k.id)
    let html = await page('admin/abuse.stx')
    expect(html).toContain(`/api/admin/abuse/keys/${k.uuid}/unthrottle`)

    expect((await unthrottle(k, {})).status).toBe(422)
    const res = await unthrottle(k, { reason: 'A store locator moves its map on every keystroke' })
    expect(res.status).toBe(200)
    expect(await isKeyThrottledNow(k.id)).toBe(false)
    expect((await unthrottle(k, { reason: 'Again' })).status).toBe(409)

    const queue = await json(await actingAs(staff).get('/api/admin/abuse'))
    expect(queue.decisions[0]).toMatchObject({ type: 'support.throttle_lifted', properties: { key: k.uuid } })
    html = await page('admin/abuse.stx')
    expect(html).not.toContain(`/api/admin/abuse/keys/${k.uuid}/unthrottle`)
    expect(html).toContain('Lifted the abuse throttle on the key Store locator')
  })

  it('points the team alert at the review page', () => {
    const alert = abuseDetected({ action: 'suspended', keyId: 7, keyName: 'x', teamId, windowStart: new Date(), requests: 10, score: 0.9, signals: { distinctPrefixes: 1, prefixSequence: 1, houseNumberWalk: 0, proximitySweep: 0, noSession: 0 } })
    expect(alert.body).toContain('/admin/abuse')
    expect(alert.body).not.toContain('unsuspendApiKey')
  })
})
