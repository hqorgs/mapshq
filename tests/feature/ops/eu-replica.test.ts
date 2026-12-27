import { afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test'
import { config } from '@stacksjs/config'
import { createApiKey } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { invalidateEntitlements } from '@stacksjs/payments'
import { http } from '@stacksjs/testing'
import { publishToReplicas, type ReplicaBox } from '../../../app/Data/replicaPublish'
import { multiRegionCostSummary } from '../../../app/Support/capacity'
import {
  configuredReplicaUrls,
  notifyReplicas,
  REPLICA_SECRET_HEADER,
  verifyReplicaSecret,
} from '../../../app/Support/replicaCache'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import Project from '../../../app/Models/Project'
import Team from '../../../app/Models/Team'
import { tsCloud } from '../../../config/cloud'
import { freshBillingState } from '../../fixtures/billing'

const originalSecret = config.mapshq.replica.secret

describe('EU replica support (#99)', () => {
  beforeAll(async () => {
    await freshBillingState('sample')
  }, 60_000)

  afterEach(() => {
    ;(config.mapshq.replica as { secret: string }).secret = originalSecret
  })

  it('declares eu-replica environment in config/cloud.ts and documents cost delta', () => {
    const eu = tsCloud.environments?.['eu-replica']
    expect(eu).toBeDefined()
    expect(eu?.region).toBe('eu-central-1')
    expect(eu?.variables?.MAPS_REPLICA_ROLE).toBe('replica')
    expect(eu?.variables?.MAPS_REGION).toBe('eu-central-1')
    // Room for a refresh beside the address files, and for two releases on disk (ADR 0002).
    expect(eu?.infrastructure?.compute?.size).toBe('m7g.xlarge')
    expect(eu?.infrastructure?.compute?.disk?.size).toBeGreaterThanOrEqual(2 * 18.5 + 30)
    // The shared host's own settings stay as they are.
    expect(tsCloud.infrastructure?.compute?.size).toBe('m7g.large')

    const cost = multiRegionCostSummary()
    expect(cost.euReplicaDeltaUsd).toBeGreaterThan(0)
    expect(cost.twoBoxMonthlyUsd).toBe(cost.singleBoxMonthlyUsd + cost.euReplicaDeltaUsd)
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
    ;(config.mapshq.replica as { secret: string }).secret = ''
    const unconfigured = await http.post('/api/internal/replica/invalidate', { body: { keyIds: [5] } })
    expect(unconfigured.status).toBe(503)

    ;(config.mapshq.replica as { secret: string }).secret = 'replica-test-secret'
    const badAuth = await http.post('/api/internal/replica/invalidate', {
      headers: { [REPLICA_SECRET_HEADER]: 'wrong-secret' },
      body: { keyIds: [5] },
    })
    expect(badAuth.status).toBe(401)

    const okRes = await http.post('/api/internal/replica/invalidate', {
      headers: { [REPLICA_SECRET_HEADER]: 'replica-test-secret' },
      body: { keyIds: [5] },
    })
    expect(okRes.status).toBe(200)
    const json = await okRes.json<{ ok: boolean, invalidated: { keys: number } }>()
    expect(json.ok).toBe(true)
    expect(json.invalidated.keys).toBe(1)
  })

  it('stops a key revoked on the primary at once, not when the cached check expires (#99)', async () => {
    ;(config.mapshq.replica as { secret: string }).secret = 'replica-test-secret'
    const team = await Team.create({ name: 'Replica Revoke Co' })
    await recordTermsAcceptance(Number(team.id), currentTermsVersion())
    invalidateEntitlements({ type: 'team', id: Number(team.id) })
    const project = await Project.create({ team_id: team.id, name: 'Replica App', slug: 'replica-revoke-app' })
    const made = await createApiKey({ owner: { type: 'Project', id: Number(project.id) }, name: 'Server', kind: 'secret', scopes: ['usage:read'] })
    const usage = () => http.get('/v1/usage', { headers: { 'X-MapsHQ-Key': made.plaintext } })
    // Checked once here, so this box holds the check for config.auth.apiKeys.cacheTtlSeconds.
    expect((await usage()).status).toBe(200)

    // Revoked on the primary: its own process forgets the key, this one does not.
    await db.updateTable('api_keys').set({ revoked_at: new Date().toISOString() } as never).where('id', '=', Number(made.key.id)).execute()
    expect((await usage()).status).toBe(200)

    // The primary's push reaches this box, which stops accepting the key at once.
    const pushed = await http.post('/api/internal/replica/invalidate', { headers: { [REPLICA_SECRET_HEADER]: 'replica-test-secret' }, body: { keyIds: [Number(made.key.id)] } })
    expect(pushed.status).toBe(200)
    expect((await usage()).status).toBe(401)
  })

  it('tells the replicas to forget a team whose subscription changed (#99)', async () => {
    ;(config.mapshq.replica as { secret: string, urls: string }).secret = 'replica-test-secret'
    const replica = config.mapshq.replica as { urls: string }
    const savedUrls = replica.urls
    replica.urls = 'https://eu.api.mapshq.test'
    const seen: Array<{ url: string, body: unknown }> = []
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (url: string | URL, init?: RequestInit) => {
      seen.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) })
      return Response.json({ ok: true })
    }) as never)
    try {
      const { default: listener } = await import('../../../app/Listeners/Replica/InvalidateReplicaTeam')
      expect(listener.listensTo).toBe('subscription:updated')
      await listener.handle({ teamId: 77, subscription: 'sub_1', status: 'active', plan: 'pro', previousStatus: 'trialing' } as never)
      expect(seen).toEqual([{ url: 'https://eu.api.mapshq.test/api/internal/replica/invalidate', body: { teamIds: [77] } }])
    }
    finally {
      fetchSpy.mockRestore()
      replica.urls = savedUrls
    }
  })

  it('holds a team suspended on the primary at once, through the same push (#99, #74)', async () => {
    ;(config.mapshq.replica as { secret: string }).secret = 'replica-test-secret'
    const { teamSuspension } = await import('../../../app/Support/suspension')
    const team = await Team.create({ name: 'Replica Suspend Co' })
    expect(await teamSuspension(Number(team.id))).toBeNull()
    // Suspended on the primary: this box still has the answer it cached.
    await db.updateTable('teams').set({ suspended_at: new Date().toISOString(), suspension_reason: 'Unpaid' } as never).where('id', '=', Number(team.id)).execute()
    expect(await teamSuspension(Number(team.id))).toBeNull()
    const pushed = await http.post('/api/internal/replica/invalidate', { headers: { [REPLICA_SECRET_HEADER]: 'replica-test-secret' }, body: { teamIds: [Number(team.id)] } })
    expect(pushed.status).toBe(200)
    expect((await teamSuspension(Number(team.id)))?.reason).toBe('Unpaid')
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
