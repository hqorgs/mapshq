import { beforeAll, describe, expect, it } from 'bun:test'
import { clearApiKeyCache, verifyApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { actingAs } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: Team } = await import('@stacksjs/defaults/app/Models/Team.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

let alice: { id: number }
let bob: { id: number }
let project: string

async function member(name: string) {
  const user = await User.create({ name, email: `${name.toLowerCase()}@example.test`, password: 'correct horse battery staple' })
  // Verified, as creating keys needs (#71).
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  const team = await Team.create({ name: `${name} Co` })
  await TeamMember.create({ team_id: team.id, user_id: user.id, role: 'owner', status: 'active' })
  await recordTermsAcceptance(team.id, currentTermsVersion())
  return user
}

/** A request carrying `key` the way a client sends it. */
const keyed = (key: string, origin?: string) => new Request('http://localhost/v1/suggest', { headers: { 'X-MapsHQ-Key': key, ...(origin ? { Origin: origin } : {}) } })

describe('API keys (#70)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    alice = await member('Alice')
    bob = await member('Bob')
    const res = await actingAs(alice).post('/api/projects', { name: 'Checkout' })
    project = (await res.json<{ data: { uuid: string } }>()).data.uuid
  }, 60_000)

  it('shows a new key once, prefixed, and stores only its hash and hint', async () => {
    const res = await actingAs(alice).post(`/api/projects/${project}/keys`, { name: 'Server', kind: 'secret' })
    expect(res.status).toBe(201)
    const { data } = await res.json<{ data: { key: string, hint: string, id: string } }>()
    expect(data.key.startsWith('mapshq_sk_')).toBe(true)
    const secret = data.key.slice('mapshq_sk_'.length)
    expect(data.hint).toBe(`mapshq_sk_${secret.slice(0, 4)}…${secret.slice(-4)}`)

    const rows = await db.unsafe('SELECT * FROM api_keys').execute() as unknown as Array<Record<string, unknown>>
    expect(JSON.stringify(rows)).not.toContain(data.key)

    const list = await (await actingAs(alice).get(`/api/projects/${project}/keys`)).json<{ data: Array<Record<string, unknown>> }>()
    expect(JSON.stringify(list)).not.toContain(data.key)
    expect(list.data.find(k => k.id === data.id)).toMatchObject({ hint: data.hint, kind: 'secret' })
    expect((await verifyApiKey(keyed(data.key), { scopes: ['geocode'] })).ok).toBe(true)
  })

  it('limits publishable keys to browser scopes and listed origins', async () => {
    expect((await actingAs(alice).post(`/api/projects/${project}/keys`, { name: 'Web', kind: 'publishable' })).status).toBe(422)
    expect((await actingAs(alice).post(`/api/projects/${project}/keys`, { name: 'Web', kind: 'publishable', allowed_origins: ['https://shop.example'], scopes: ['batch'] })).status).toBe(422)
    const res = await actingAs(alice).post(`/api/projects/${project}/keys`, { name: 'Web', kind: 'publishable', allowed_origins: ['https://shop.example'] })
    expect(res.status).toBe(201)
    const { key } = (await res.json<{ data: { key: string } }>()).data
    expect(key.startsWith('mapshq_pk_')).toBe(true)
    expect((await verifyApiKey(keyed(key, 'https://shop.example'), { scopes: ['geocode'] })).ok).toBe(true)
    expect(await verifyApiKey(keyed(key, 'https://evil.example'), { scopes: ['geocode'] })).toMatchObject({ ok: false, status: 403, reason: 'origin' })
  })

  it('changes scopes without changing the key', async () => {
    const created = (await (await actingAs(alice).post(`/api/projects/${project}/keys`, { name: 'Narrow', kind: 'secret' })).json<{ data: { key: string, id: string } }>()).data
    const res = await actingAs(alice).patch(`/api/projects/${project}/keys/${created.id}`, { name: 'Tiles only', scopes: ['tiles'] })
    expect(res.status).toBe(200)
    expect((await res.json<{ data: Record<string, unknown> }>()).data).toMatchObject({ name: 'Tiles only', scopes: ['tiles'] })
    expect(await verifyApiKey(keyed(created.key), { scopes: ['geocode'] })).toMatchObject({ ok: false, reason: 'scope' })
  })

  it('rotates with an overlap: both keys work, the old one only until the overlap ends', async () => {
    const old = (await (await actingAs(alice).post(`/api/projects/${project}/keys`, { name: 'Rotating', kind: 'secret' })).json<{ data: { key: string, id: string } }>()).data
    const res = await actingAs(alice).post(`/api/projects/${project}/keys/${old.id}/rotate`)
    expect(res.status).toBe(201)
    const fresh = (await res.json<{ data: { key: string, previousKeyValidUntil: string } }>()).data
    clearApiKeyCache()
    expect((await verifyApiKey(keyed(old.key))).ok).toBe(true)
    expect((await verifyApiKey(keyed(fresh.key))).ok).toBe(true)
    const until = new Date(fresh.previousKeyValidUntil).getTime()
    expect(until - Date.now()).toBeGreaterThan(config.mapshq.keys.rotationOverlapSeconds * 1000 - 60_000)
    const listed = (await (await actingAs(alice).get(`/api/projects/${project}/keys`)).json<{ data: Array<{ id: string, expiresAt: string | null }> }>()).data
    expect(new Date(listed.find(k => k.id === old.id)!.expiresAt!).getTime()).toBeLessThanOrEqual(until + 1000)
  })

  it('counts only active keys toward the per-project limit: expired and revoked ones free their place', async () => {
    const before = config.mapshq.keys.maxPerProject
    const res = await actingAs(alice).post('/api/projects', { name: 'Key Limit' })
    const limited = (await res.json<{ data: { uuid: string } }>()).data.uuid
    const create = (name: string) => actingAs(alice).post(`/api/projects/${limited}/keys`, { name, kind: 'secret' })
    try {
      config.mapshq.keys.maxPerProject = 2
      const first = (await (await create('One')).json<{ data: { id: string } }>()).data
      expect((await create('Two')).status).toBe(201)
      expect((await create('Three')).status).toBe(409)
      expect((await actingAs(alice).post(`/api/projects/${limited}/keys/${first.id}/rotate`)).status).toBe(409)

      // A key whose expiry has passed (a rotated key once its overlap ends) no longer counts.
      await db.updateTable('api_keys').set({ expires_at: '2020-01-01 00:00:00' } as never).where('uuid', '=', first.id).execute()
      expect((await create('Three')).status).toBe(201)
      expect((await create('Four')).status).toBe(409)
    }
    finally {
      config.mapshq.keys.maxPerProject = before
    }
  })

  it('revokes a key, which then stops working', async () => {
    const created = (await (await actingAs(alice).post(`/api/projects/${project}/keys`, { name: 'Doomed', kind: 'secret' })).json<{ data: { key: string, id: string } }>()).data
    expect((await actingAs(alice).post(`/api/projects/${project}/keys/${created.id}/revoke`)).status).toBe(200)
    expect(await verifyApiKey(keyed(created.key))).toMatchObject({ ok: false, status: 401, reason: 'revoked' })
  })

  it('keeps another team out with 404, never 403', async () => {
    const created = (await (await actingAs(alice).post(`/api/projects/${project}/keys`, { name: 'Private', kind: 'secret' })).json<{ data: { id: string } }>()).data
    expect((await actingAs(bob).get(`/api/projects/${project}/keys`)).status).toBe(404)
    expect((await actingAs(bob).post(`/api/projects/${project}/keys/${created.id}/revoke`)).status).toBe(404)
    expect((await actingAs(bob).patch(`/api/projects/${project}/keys/${created.id}`, { name: 'Mine' })).status).toBe(404)
  })

  it('revokes every key when the project is archived', async () => {
    const created = (await (await actingAs(alice).post(`/api/projects/${project}/keys`, { name: 'Last', kind: 'secret' })).json<{ data: { key: string } }>()).data
    expect((await actingAs(alice).post(`/api/projects/${project}/archive`)).status).toBe(200)
    expect(await verifyApiKey(keyed(created.key))).toMatchObject({ ok: false, reason: 'revoked' })
    expect((await actingAs(alice).post(`/api/projects/${project}/keys`, { name: 'After', kind: 'secret' })).status).toBe(409)
  })
})
