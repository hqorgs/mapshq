import { beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { createApiKey, revokeApiKey, suspendApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { refreshDatabase } from '@stacksjs/testing/database'
import { KvProvider } from '@stacksjs/ts-cloud/kv'
import { reinstateTeam, suspendTeam } from '../../../app/Support/suspension'
import { clearTileKeyNamespaceCache, publishTileKeys } from '../../../app/Tiles/keyStatus'
import { testProject } from '../../fixtures/keys'

const ACCOUNT = 'acc-tiles'
const BASE = `/client/v4/accounts/${ACCOUNT}/storage/kv/namespaces`

/**
 * Cloudflare's KV account API, in memory: namespaces, key listing with
 * metadata, bulk writes and bulk deletes. Every write is recorded, so a test
 * can tell a run that changed nothing from one that rewrote everything.
 */
function fakeKv() {
  const namespaces = new Map<string, { title: string, entries: Map<string, { value: string, metadata?: unknown, expiration?: number }> }>()
  const writes: Array<{ method: string, path: string, body: unknown }> = []
  const ok = (result: unknown, info: Record<string, unknown> = {}) => Response.json({ success: true, errors: [], messages: [], result, result_info: info })

  const fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input)
    const method = (init.method ?? 'GET').toUpperCase()
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    if (method !== 'GET')
      writes.push({ method, path: url.pathname, body })
    if (url.pathname === BASE && method === 'GET')
      return ok([...namespaces].map(([id, ns]) => ({ id, title: ns.title })))
    if (url.pathname === BASE && method === 'POST') {
      const id = `ns${namespaces.size + 1}`
      namespaces.set(id, { title: body.title, entries: new Map() })
      return ok({ id, title: body.title })
    }
    const match = url.pathname.slice(BASE.length).match(/^\/([^/]+)\/(keys|bulk|bulk\/delete)$/)
    const ns = match && namespaces.get(match[1]!)
    if (!ns)
      return Response.json({ success: false, errors: [{ code: 10013, message: 'namespace not found' }], messages: [], result: null }, { status: 404 })
    if (match[2] === 'keys')
      return ok([...ns.entries].map(([name, e]) => ({ name, ...(e.metadata ? { metadata: e.metadata } : {}), ...(e.expiration ? { expiration: e.expiration } : {}) })), { cursor: '' })
    if (match[2] === 'bulk') {
      for (const entry of body) ns.entries.set(entry.key, { value: entry.value, metadata: entry.metadata, expiration: entry.expiration })
      return ok({ successful_key_count: body.length, unsuccessful_keys: [] })
    }
    for (const key of body) ns.entries.delete(key)
    return ok({ successful_key_count: body.length, unsuccessful_keys: [] })
  }

  const entries = () => namespaces.values().next().value?.entries ?? new Map()
  return { fetch, writes, namespaces, entries, kv: new KvProvider({ apiToken: 'tok', accountId: ACCOUNT, fetch }) }
}

const sha = (key: string) => createHash('sha256').update(key).digest('hex')

describe('publishing tile keys to the Worker\'s key store (#159)', () => {
  const project = { teamId: 0, projectId: 0 }
  const keys: Record<string, { plaintext: string, id: number }> = {}

  beforeAll(async () => {
    await refreshDatabase()
    Object.assign(project, await testProject('Tile Keys'))
    const owner = { type: 'Project', id: project.projectId }
    const make = async (name: string, options: Parameters<typeof createApiKey>[0] extends infer O ? Partial<O> : never) => {
      const created = await createApiKey({ owner, name, kind: 'publishable', scopes: ['geocode', 'tiles'], allowedOrigins: ['https://shop.example'], ...options })
      keys[name] = { plaintext: created.plaintext, id: created.key.id }
    }
    await make('map', {})
    await make('expiring', { expiresAt: new Date(Date.now() + 3_600_000) })
    await make('geocode-only', { scopes: ['geocode'] })
    await make('server', { kind: 'secret', scopes: ['tiles'], allowedOrigins: [] })
    await make('revoked', {})
    await revokeApiKey(keys.revoked!.id)
    await make('suspended', {})
    await suspendApiKey(keys.suspended!.id)
    await make('expired', { expiresAt: new Date(Date.now() - 1000) })
  }, 60_000)

  beforeEach(() => {
    clearTileKeyNamespaceCache()
  })

  it('does nothing without credentials', async () => {
    expect(config.mapshq.tiles.keys.apiToken).toBe('')
    expect(await publishTileKeys()).toEqual({ written: 0, unchanged: 0, removed: 0, skipped: 'not_configured' })
  })

  it('creates the namespace and publishes exactly the keys that may load tiles', async () => {
    const fake = fakeKv()

    const result = await publishTileKeys({ kv: fake.kv })

    expect(result).toEqual({ written: 2, unchanged: 0, removed: 0 })
    expect([...fake.namespaces.values()].map(ns => ns.title)).toEqual([config.mapshq.tiles.keys.namespace])
    const entries = fake.entries()
    expect([...entries.keys()].sort()).toEqual([sha(keys.map!.plaintext), sha(keys.expiring!.plaintext)].sort())
    expect(JSON.parse(entries.get(sha(keys.map!.plaintext))!.value)).toEqual({ active: true, origins: ['https://shop.example'] })
    const expiring = entries.get(sha(keys.expiring!.plaintext))!
    expect(JSON.parse(expiring.value).expires).toBeGreaterThan(Date.now())
    expect(expiring.expiration).toBe(Math.floor(JSON.parse(expiring.value).expires / 1000))
  })

  it('writes nothing on a run with nothing new, and removes a revoked key', async () => {
    const fake = fakeKv()
    await publishTileKeys({ kv: fake.kv })
    const before = fake.writes.length

    expect(await publishTileKeys({ kv: fake.kv })).toEqual({ written: 0, unchanged: 2, removed: 0 })
    expect(fake.writes.length).toBe(before)

    await revokeApiKey(keys.expiring!.id)
    expect(await publishTileKeys({ kv: fake.kv })).toEqual({ written: 0, unchanged: 1, removed: 1 })
    expect([...fake.entries().keys()]).toEqual([sha(keys.map!.plaintext)])
  })

  it('takes a suspended team\'s keys out, and puts them back on reinstatement', async () => {
    const fake = fakeKv()
    await publishTileKeys({ kv: fake.kv })
    expect(fake.entries().size).toBe(1)

    await suspendTeam(project.teamId, 'Testing a suspension.')
    expect((await publishTileKeys({ kv: fake.kv })).removed).toBe(1)
    expect(fake.entries().size).toBe(0)

    await reinstateTeam(project.teamId)
    expect((await publishTileKeys({ kv: fake.kv })).written).toBe(1)
    expect([...fake.entries().keys()]).toEqual([sha(keys.map!.plaintext)])
  })

  it('looks the namespace up again after a run fails on a namespace that was deleted', async () => {
    const fake = fakeKv()
    await publishTileKeys({ kv: fake.kv })
    fake.namespaces.clear()

    await expect(publishTileKeys({ kv: fake.kv })).rejects.toThrow('namespace not found')
    expect((await publishTileKeys({ kv: fake.kv })).written).toBe(1)
    expect([...fake.namespaces.values()].map(ns => ns.title)).toEqual([config.mapshq.tiles.keys.namespace])
  })

  it('leaves entries it does not manage alone', async () => {
    const fake = fakeKv()
    await publishTileKeys({ kv: fake.kv })
    const [id] = [...fake.namespaces.keys()]
    await fake.kv.putValue(id!, 'notes:owner', 'ops')

    await publishTileKeys({ kv: fake.kv })

    expect(fake.entries().has('notes:owner')).toBe(true)
  })
})
