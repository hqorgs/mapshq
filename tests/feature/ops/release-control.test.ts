import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { http } from '@stacksjs/testing'
import { prepareState } from '../../../app/Data/releaseControl'
import { publishEverywhere, remoteBox } from '../../../app/Data/remoteBox'
import { PublishError } from '../../../app/Search/publish'
import { readPointer } from '../../../app/Search/release'
import { closeRuntime } from '../../../app/Search/runtime'
import { REPLICA_SECRET_HEADER } from '../../../app/Support/replicaCache'
import { freshBillingState } from '../../fixtures/billing'
import { makeSampleRelease } from '../../fixtures/release'

/**
 * Publishing one release to every serving box (#99): each box prepares it
 * before any switches, a replica through its release control routes and a
 * queued prepare, and a box that cannot switch sends the others back.
 */

const SECRET = 'release-control-secret'
const root = mkdtempSync(join(tmpdir(), 'mapshq-release-control-'))
const golden = join(root, 'golden')
const saved = {
  pointer: config.mapshq.release.pointer,
  artifacts: config.mapshq.artifacts.path,
  golden: config.mapshq.golden.dir,
  secret: config.mapshq.replica.secret,
  urls: config.mapshq.replica.urls,
}
const replica = config.mapshq.replica as { secret: string, urls: string }
const headers = { [REPLICA_SECRET_HEADER]: SECRET }

/** A replica that answers the release control routes as a healthy one would, or fails at `failAt`. */
function fakeReplica(failAt?: 'prepare' | 'switch'): { fetch: typeof fetch, calls: string[] } {
  const calls: string[] = []
  let polls = 0
  const fetcher = (async (url: string | URL, init?: RequestInit) => {
    const path = new URL(String(url)).pathname
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${path}`)
    if (new Headers(init?.headers).get(REPLICA_SECRET_HEADER) !== SECRET)
      return Response.json({ error: 'Unauthorized' }, { status: 401 })
    if (method === 'POST' && path.endsWith('/prepare'))
      return Response.json({ state: 'queued' }, { status: 202 })
    if (method === 'GET' && path.endsWith('/prepare')) {
      polls++
      if (polls < 2)
        return Response.json({ state: 'preparing' })
      return failAt === 'prepare' ? Response.json({ state: 'failed', error: 'canary failed' }) : Response.json({ state: 'prepared' })
    }
    if (path.endsWith('/switch'))
      return failAt === 'switch' ? Response.json({ error: 'disk full' }, { status: 500 }) : Response.json({ confirmed: true })
    if (path.endsWith('/rollback'))
      return Response.json({ confirmed: true })
    return new Response('not found', { status: 404 })
  }) as typeof fetch
  return { fetch: fetcher, calls }
}

/**
 * A sample release in the managed releases directory, made when it is not
 * there: preparing a release removes the others but the live one, as it does
 * on a serving box to make room.
 */
async function release(id: string): Promise<string> {
  if (!existsSync(join(root, id, 'manifest.json')))
    await makeSampleRelease(join(root, id), id)
  return id
}

const replicas = (fake: { fetch: typeof fetch }) => ({ urls: ['https://eu.api.mapshq.test'], secret: SECRET, fetch: fake.fetch, pollMs: 1, sleep: async () => {} })

describe('publishing a release to every box (#99)', () => {
  beforeAll(async () => {
    await freshBillingState('sample')
    await closeRuntime()
    mkdirSync(golden, { recursive: true })
    writeFileSync(join(golden, 'de.jsonl'), `${JSON.stringify({ q: 'hauptstraße 12 berlin', class: 'clean', country: 'DE', expectText: 'Hauptstraße 12' })}\n`)
    config.mapshq.release.pointer = join(root, 'current.json')
    ;(config.mapshq.artifacts as { path: string }).path = root
    ;(config.mapshq.golden as { dir: string }).dir = golden
    replica.secret = SECRET
    replica.urls = ''
  }, 60_000)

  afterAll(async () => {
    config.mapshq.release.pointer = saved.pointer
    ;(config.mapshq.artifacts as { path: string }).path = saved.artifacts
    ;(config.mapshq.golden as { dir: string }).dir = saved.golden
    replica.secret = saved.secret
    replica.urls = saved.urls
    await closeRuntime()
    rmSync(root, { recursive: true, force: true })
  })

  it('answers release control only to the replica secret, and not at all without one', async () => {
    expect((await http.post('/api/internal/release/prepare', { body: { release: 'rc-a' } })).status).toBe(401)
    expect((await http.post('/api/internal/release/switch', { headers: { [REPLICA_SECRET_HEADER]: 'wrong' }, body: { release: 'rc-a' } })).status).toBe(401)
    expect((await http.post('/api/internal/release/prepare', { headers, body: { release: '../etc' } })).status).toBe(422)
    replica.secret = ''
    try {
      expect((await http.post('/api/internal/release/prepare', { headers, body: { release: 'rc-a' } })).status).toBe(503)
    }
    finally {
      replica.secret = SECRET
    }
  })

  it('prepares a release on a replica without switching, then switches only to a prepared one', async () => {
    await release('rc-a')
    expect((await http.post('/api/internal/release/switch', { headers, body: { release: 'rc-a' } })).status).toBe(409)
    const queued = await http.post('/api/internal/release/prepare', { headers, body: { release: 'rc-a' } })
    expect(queued.status).toBe(202)
    const state = await http.get('/api/internal/release/prepare?release=rc-a', { headers })
    expect(await state.json()).toMatchObject({ release: 'rc-a', state: 'prepared', error: null })
    expect(readPointer()?.release).not.toBe('rc-a')

    const switched = await http.post('/api/internal/release/switch', { headers, body: { release: 'rc-a' } })
    expect(switched.status).toBe(200)
    expect(await switched.json()).toMatchObject({ release: 'rc-a', confirmed: true })
    expect(readPointer()?.release).toBe('rc-a')
  }, 60_000)

  it('records a prepare that fails, and leaves the live release alone', async () => {
    const monitoring = config.mapshq.monitoring as { queries: Record<string, Array<{ q: string, countries?: string[], expectText?: string }>> }
    const probes = monitoring.queries
    // A status probe the release cannot answer fails its canary.
    monitoring.queries = { eu: [{ q: 'nowhere lane 99 berlin', countries: ['DE'], expectText: 'Nowhere Lane 99' }] }
    try {
      await http.post('/api/internal/release/prepare', { headers, body: { release: await release('rc-e') } })
    }
    finally {
      monitoring.queries = probes
    }
    const state = await prepareState('rc-e')
    expect(state.state).toBe('failed')
    expect(state.error).toMatch(/failed the canary, nothing was switched: .*Nowhere Lane 99/)
    expect(readPointer()?.release).toBe('rc-a')
  }, 60_000)

  it('refuses a prepare another box queued, and reports it failed there', async () => {
    const { runPrepare } = await import('../../../app/Data/releaseControl')
    const before = readPointer()?.release
    const taken = await runPrepare('rc-z', 'eu-central-1')
    expect(taken).toMatchObject({ state: 'failed', error: expect.stringContaining('queued on eu-central-1 was taken by a worker on') })
    const region = config.mapshq.replica as { region: string }
    const own = region.region
    region.region = 'eu-central-1'
    try {
      expect(await prepareState('rc-z')).toMatchObject({ state: 'failed' })
    }
    finally {
      region.region = own
    }
    expect(await prepareState('rc-z')).toMatchObject({ state: 'unknown' })
    expect(readPointer()?.release).toBe(before)
  })

  it('rolls a replica back only to the release its live one replaced', async () => {
    await http.post('/api/internal/release/prepare', { headers, body: { release: await release('rc-b') } })
    expect((await http.post('/api/internal/release/switch', { headers, body: { release: 'rc-b' } })).status).toBe(200)
    expect((await http.post('/api/internal/release/rollback', { headers, body: { release: 'rc-c' } })).status).toBe(409)
    const back = await http.post('/api/internal/release/rollback', { headers, body: { release: 'rc-a' } })
    expect(back.status).toBe(200)
    expect(readPointer()?.release).toBe('rc-a')
  }, 60_000)

  it('publishes to this box alone when no replica is configured', async () => {
    const { result, rollout } = await publishEverywhere(await release('rc-b'), { goldenDir: golden })
    expect(rollout).toBeNull()
    expect(result).toMatchObject({ release: 'rc-b', previous: 'rc-a', confirmed: true })
  }, 60_000)

  it('prepares on every box before any switches, then switches each', async () => {
    const fake = fakeReplica()
    const { result, rollout } = await publishEverywhere(await release('rc-c'), { goldenDir: golden, replicas: replicas(fake) })
    expect(result.release).toBe('rc-c')
    expect(rollout?.ok).toBe(true)
    expect(rollout?.boxes.map(b => [b.id, b.prepared, b.activated])).toEqual([['primary', true, true], ['https://eu.api.mapshq.test', true, true]])
    expect(fake.calls).toEqual([
      'POST /api/internal/release/prepare',
      'GET /api/internal/release/prepare',
      'GET /api/internal/release/prepare',
      'POST /api/internal/release/switch',
    ])
    expect(readPointer()?.release).toBe('rc-c')
  }, 60_000)

  it('switches no box when a replica cannot prepare the release', async () => {
    const fake = fakeReplica('prepare')
    const failed = publishEverywhere(await release('rc-d'), { goldenDir: golden, replicas: replicas(fake) })
    await expect(failed).rejects.toThrow(PublishError)
    await expect(failed).rejects.toThrow(/no box was switched.*could not prepare rc-d: canary failed/)
    expect(fake.calls).not.toContain('POST /api/internal/release/switch')
    expect(readPointer()?.release).toBe('rc-c')
  }, 60_000)

  it('sends this box back when a replica cannot switch', async () => {
    const fake = fakeReplica('switch')
    const failed = publishEverywhere(await release('rc-d'), { goldenDir: golden, replicas: replicas(fake) })
    await expect(failed).rejects.toThrow(/went back to rc-c.*answered 500.*disk full/)
    expect(readPointer()?.release).toBe('rc-c')
  }, 60_000)

  it('refuses to publish to configured replicas without the replica secret', async () => {
    await expect(publishEverywhere('rc-d', { goldenDir: golden, replicas: { urls: ['https://eu.api.mapshq.test'], secret: '' } })).rejects.toThrow(/MAPS_REPLICA_SECRET/)
  })

  it('reports a replica that never heard of the prepare', async () => {
    const box = remoteBox('https://eu.api.mapshq.test', {
      secret: SECRET,
      sleep: async () => {},
      fetch: (async (_url: string | URL, init?: RequestInit) => Response.json(init?.method === 'POST' ? { state: 'queued' } : { state: 'unknown' }, { status: init?.method === 'POST' ? 202 : 200 })) as typeof fetch,
    })
    await expect(box.prepare('rc-d')).rejects.toThrow(/no record of preparing rc-d; is its queue worker running/)
  })
})
