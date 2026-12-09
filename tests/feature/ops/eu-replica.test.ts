import { afterEach, beforeAll, describe, expect, it } from 'bun:test'
import process from 'node:process'
import { http } from '@stacksjs/testing'
import { publishToReplicas, type ReplicaBox } from '../../../app/Data/replicaPublish'
import { multiRegionCostSummary } from '../../../app/Support/capacity'
import {
  configuredReplicaUrls,
  notifyReplicas,
  REPLICA_SECRET_HEADER,
  ReplicaKeyCache,
  replicaKeyCache,
  verifyReplicaSecret,
} from '../../../app/Support/replicaCache'
import { tsCloud } from '../../../config/cloud'
import { freshBillingState } from '../../fixtures/billing'

const originalSecret = process.env.MAPS_REPLICA_SECRET

describe('EU replica support (#99)', () => {
  beforeAll(async () => {
    await freshBillingState('sample')
  }, 60_000)

  afterEach(() => {
    replicaKeyCache.clear()
    if (originalSecret === undefined)
      delete process.env.MAPS_REPLICA_SECRET
    else
      process.env.MAPS_REPLICA_SECRET = originalSecret
  })

  it('declares eu-replica environment in config/cloud.ts and documents cost delta', () => {
    const eu = tsCloud.environments?.['eu-replica']
    expect(eu).toBeDefined()
    expect(eu?.region).toBe('eu-central-1')
    expect(eu?.variables?.MAPS_REPLICA_ROLE).toBe('replica')
    expect(eu?.variables?.MAPS_REGION).toBe('eu-central-1')

    const cost = multiRegionCostSummary()
    expect(cost.euReplicaDeltaUsd).toBeGreaterThan(0)
    expect(cost.twoBoxMonthlyUsd).toBe(cost.singleBoxMonthlyUsd + cost.euReplicaDeltaUsd)
  })

  it('caches keys with TTL and invalidates by key, team, or clearAll', () => {
    let clock = 1_000
    const cache = new ReplicaKeyCache({ ttlMs: 30_000, now: () => clock })
    cache.set({ keyId: 10, teamId: 1, projectId: 2, scopes: ['geocode'], revoked: false, suspended: false, plan: 'pro' })
    cache.set({ keyId: 11, teamId: 1, projectId: 2, scopes: ['geocode'], revoked: false, suspended: false, plan: 'pro' })
    cache.set({ keyId: 20, teamId: 2, projectId: 3, scopes: ['geocode'], revoked: false, suspended: false, plan: 'free' })

    expect(cache.get(10)?.plan).toBe('pro')
    expect(cache.invalidateKey(10)).toBe(true)
    expect(cache.get(10)).toBeNull()

    expect(cache.invalidateTeam(1)).toBe(1)
    expect(cache.get(11)).toBeNull()
    expect(cache.get(20)?.teamId).toBe(2)

    clock += 31_000
    expect(cache.get(20)).toBeNull()
  })

  it('dispatches signed push invalidations to configured replica URLs', async () => {
    expect(configuredReplicaUrls(' https://eu.api.mapshq.org/ , https://eu2.api.mapshq.org ')).toEqual([
      'https://eu.api.mapshq.org',
      'https://eu2.api.mapshq.org',
    ])
    expect(verifyReplicaSecret('secret-123', 'secret-123')).toBe(true)
    expect(verifyReplicaSecret('wrong', 'secret-123')).toBe(false)

    const seen: Array<{ url: string, secret: string | null, body: unknown }> = []
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      seen.push({
        url: String(input),
        secret: headers.get(REPLICA_SECRET_HEADER),
        body: JSON.parse(String(init?.body ?? '{}')),
      })
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }) as typeof fetch

    const outcomes = await notifyReplicas(
      { keyIds: [42], teamIds: [7] },
      { urls: ['https://eu.api.mapshq.org'], secret: 'shared-secret', fetch: mockFetch },
    )
    expect(outcomes).toEqual([{ url: 'https://eu.api.mapshq.org', ok: true, status: 200 }])
    expect(seen).toEqual([{
      url: 'https://eu.api.mapshq.org/api/internal/replica/invalidate',
      secret: 'shared-secret',
      body: { keyIds: [42], teamIds: [7] },
    }])
  })

  it('rejects unauthorized requests and invalidates live cache via POST /api/internal/replica/invalidate', async () => {
    delete process.env.MAPS_REPLICA_SECRET
    const unconfigured = await http.post('/api/internal/replica/invalidate', { body: { keyIds: [5] } })
    expect(unconfigured.status).toBe(503)

    process.env.MAPS_REPLICA_SECRET = 'replica-test-secret'
    const badAuth = await http.post('/api/internal/replica/invalidate', {
      headers: { [REPLICA_SECRET_HEADER]: 'wrong-secret' },
      body: { keyIds: [5] },
    })
    expect(badAuth.status).toBe(401)

    replicaKeyCache.set({ keyId: 5, teamId: 99, projectId: 1, scopes: ['geocode'], revoked: false, suspended: false, plan: 'pro' })
    expect(replicaKeyCache.get(5)).not.toBeNull()

    const okRes = await http.post('/api/internal/replica/invalidate', {
      headers: { [REPLICA_SECRET_HEADER]: 'replica-test-secret' },
      body: { keyIds: [5] },
    })
    expect(okRes.status).toBe(200)
    const json = await okRes.json<{ ok: boolean, invalidated: { keys: number } }>()
    expect(json.ok).toBe(true)
    expect(json.invalidated.keys).toBe(1)
    expect(replicaKeyCache.get(5)).toBeNull()
  })

  it('runs two-phase multi-box publish and rolls back already-flipped boxes on activation failure', async () => {
    const events: string[] = []
    let clock = 10_000
    const boxes: ReplicaBox[] = [
      {
        id: 'primary',
        region: 'us-east-1',
        prepare: async (r) => { events.push(`prepare:primary:${r}`) },
        activate: async (r) => { clock += 500; events.push(`activate:primary:${r}`) },
        rollback: async (r) => { events.push(`rollback:primary:${r}`) },
      },
      {
        id: 'eu',
        region: 'eu-central-1',
        prepare: async (r) => { events.push(`prepare:eu:${r}`) },
        activate: async (r) => { clock += 750; events.push(`activate:eu:${r}`) },
        rollback: async (r) => { events.push(`rollback:eu:${r}`) },
      },
    ]

    const ok = await publishToReplicas(boxes, '2026-12-08', '2026-11-01', { now: () => clock })
    expect(ok.ok).toBe(true)
    expect(ok.rolledBack).toBe(false)
    expect(ok.pointerSkewMs).toBe(750)
    expect(ok.withinConsistencyWindow).toBe(true)
    expect(events).toEqual([
      'prepare:primary:2026-12-08',
      'prepare:eu:2026-12-08',
      'activate:primary:2026-12-08',
      'activate:eu:2026-12-08',
    ])

    // Activation failure on second box rolls back first box.
    const failEvents: string[] = []
    const failingBoxes: ReplicaBox[] = [
      {
        id: 'primary',
        region: 'us-east-1',
        prepare: async () => {},
        activate: async () => { failEvents.push('activate:primary') },
        rollback: async (prev) => { failEvents.push(`rollback:primary:${prev}`) },
      },
      {
        id: 'eu',
        region: 'eu-central-1',
        prepare: async () => {},
        activate: async () => { throw new Error('health probe failed') },
        rollback: async () => { failEvents.push('rollback:eu') },
      },
    ]
    const failed = await publishToReplicas(failingBoxes, '2026-12-08', '2026-11-01')
    expect(failed.ok).toBe(false)
    expect(failed.rolledBack).toBe(true)
    expect(failEvents).toEqual(['activate:primary', 'rollback:primary:2026-11-01'])
  })
})
