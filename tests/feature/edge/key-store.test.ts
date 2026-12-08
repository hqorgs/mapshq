import { beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { createApiKey, revokeApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { refreshDatabase } from '@stacksjs/testing/database'
import { publishEdgeKeys } from '../../../app/Edge/keyStore'
import { clearKvNamespaceCache } from '../../../app/Support/kvSync'
import { createOverlay, deleteOverlay } from '../../../app/Search/Overlay/OverlayLookup'
import { reinstateTeam, suspendTeam } from '../../../app/Support/suspension'
import { testProject } from '../../fixtures/keys'
import { fakeKv } from '../../fixtures/kv'

const ACCOUNT = 'acc-edge'
const sha = (key: string) => createHash('sha256').update(key).digest('hex')

describe('publishing the API edge key store (#62)', () => {
  const keys: Record<string, string> = {}
  let shop = { teamId: 0, projectId: 0 }
  let overlaid = { teamId: 0, projectId: 0 }

  beforeAll(async () => {
    await refreshDatabase()
    shop = await testProject('Edge Shop')
    overlaid = await testProject('Edge Overlaid')
    const eu = await testProject('Edge EU')
    await db.updateTable('projects').set({ region: 'eu' } as never).where('id', '=', eu.projectId).execute()

    const make = async (name: string, projectId: number, options: Record<string, unknown>) => {
      const created = await createApiKey({ owner: { type: 'Project', id: projectId }, name, kind: 'publishable', scopes: ['geocode'], allowedOrigins: ['https://Shop.example/'], ...options })
      keys[name] = created.plaintext
      return created.key.id
    }
    await make('browser', shop.projectId, {})
    await make('server', shop.projectId, { kind: 'secret', allowedOrigins: [] })
    await make('everything', shop.projectId, { kind: 'secret', scopes: ['*'], allowedOrigins: [] })
    await make('tiles-only', shop.projectId, { scopes: ['tiles'] })
    await make('ip-bound', shop.projectId, { kind: 'secret', allowedOrigins: [], allowedIps: ['203.0.113.7'] })
    await make('eu', eu.projectId, {})
    await make('overlaid', overlaid.projectId, {})
    await createOverlay({ teamId: overlaid.teamId, projectId: overlaid.projectId, limit: null }, { label: 'Warehouse 7', lat: 40.7, lng: -74, country: 'US' } as never)
    keys.revokedId = String(await make('revoked', shop.projectId, {}))
    await revokeApiKey(Number(keys.revokedId))
  }, 60_000)

  beforeEach(() => {
    clearKvNamespaceCache()
  })

  it('does nothing without credentials', async () => {
    expect(config.mapshq.edge.keys.apiToken).toBe('')
    expect(await publishEdgeKeys()).toEqual({ written: 0, unchanged: 0, removed: 0, skipped: 'not_configured' })
  })

  it('lists exactly the keys whose requests the edge may answer, and the release', async () => {
    const fake = fakeKv(ACCOUNT)
    const result = await publishEdgeKeys({ kv: fake.kv, release: 'r1' })

    expect(result).toEqual({ written: 4, unchanged: 0, removed: 0 })
    expect([...fake.namespaces.values()].map(ns => ns.title)).toEqual(['mapshq-api-keys'])
    const entries = fake.entries()
    expect([...entries.keys()].sort()).toEqual(['release', sha(keys.browser!), sha(keys.server!), sha(keys.everything!)].sort())
    expect(entries.get('release')!.value).toBe('r1')
    expect(JSON.parse(entries.get(sha(keys.browser!))!.value)).toEqual({ kind: 'publishable', origins: ['https://shop.example'], poi: false })
    expect(JSON.parse(entries.get(sha(keys.server!))!.value)).toEqual({ kind: 'secret', origins: [], poi: false })
  })

  it('writes nothing when nothing changed, and follows a new release', async () => {
    const fake = fakeKv(ACCOUNT)
    await publishEdgeKeys({ kv: fake.kv, release: 'r1' })
    const before = fake.writes.length
    expect(await publishEdgeKeys({ kv: fake.kv, release: 'r1' })).toEqual({ written: 0, unchanged: 4, removed: 0 })
    expect(fake.writes.length).toBe(before)

    expect(await publishEdgeKeys({ kv: fake.kv, release: 'r2' })).toEqual({ written: 1, unchanged: 3, removed: 0 })
    expect(fake.entries().get('release')!.value).toBe('r2')

    // No release loaded: the entry goes, and the Worker forwards everything.
    expect((await publishEdgeKeys({ kv: fake.kv, release: null })).removed).toBe(1)
    expect(fake.entries().has('release')).toBe(false)
  })

  it('takes a suspended team\'s keys out, and puts them back on reinstatement', async () => {
    const fake = fakeKv(ACCOUNT)
    await publishEdgeKeys({ kv: fake.kv, release: 'r1' })
    await suspendTeam(shop.teamId, 'Testing the edge store.')
    expect((await publishEdgeKeys({ kv: fake.kv, release: 'r1' })).removed).toBe(3)
    await reinstateTeam(shop.teamId)
    expect((await publishEdgeKeys({ kv: fake.kv, release: 'r1' })).written).toBe(3)
  })

  it('lists a project\'s keys once its last overlay place is gone', async () => {
    const fake = fakeKv(ACCOUNT)
    await publishEdgeKeys({ kv: fake.kv, release: 'r1' })
    expect(fake.entries().has(sha(keys.overlaid!))).toBe(false)

    const [place] = await db.selectFrom('overlay_places').select('public_id').where('project_id', '=', overlaid.projectId).execute() as Array<{ public_id: string }>
    await deleteOverlay(overlaid.projectId, place!.public_id)
    expect((await publishEdgeKeys({ kv: fake.kv, release: 'r1' })).written).toBe(1)
    expect(fake.entries().has(sha(keys.overlaid!))).toBe(true)
  })

  it('leaves entries it does not manage alone', async () => {
    const fake = fakeKv(ACCOUNT)
    await publishEdgeKeys({ kv: fake.kv, release: 'r1' })
    const [id] = [...fake.namespaces.keys()]
    await fake.kv.putValue(id!, 'notes:owner', 'ops')
    await publishEdgeKeys({ kv: fake.kv, release: 'r1' })
    expect(fake.entries().has('notes:owner')).toBe(true)
  })
})
