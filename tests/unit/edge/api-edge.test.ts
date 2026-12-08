import type { EdgeCacheLike, KvNamespaceLike } from '../../../cloud/workers/api-edge'
import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { cdnMaxAge, createApiEdge } from '../../../cloud/workers/api-edge'

const API = 'https://api.mapshq.org'
const PK = 'mapshq_pk_test'
const SK = 'mapshq_sk_test'
const sha = (key: string) => createHash('sha256').update(key).digest('hex')

interface Setup {
  /** Key store entries by plaintext key. */
  keys?: Record<string, object>
  release?: string | null
  /** The origin's answer to a forwarded request. */
  origin?: (request: Request) => Response
  /** The origin's answer to a replay. */
  replay?: (request: Request) => Response
}

function setup(options: Setup = {}) {
  let clock = Date.parse('2026-12-08T12:00:00Z')
  const kvEntries = new Map<string, string>()
  if (options.release !== null)
    kvEntries.set('release', options.release ?? 'r1')
  for (const [key, status] of Object.entries(options.keys ?? {
    [PK]: { kind: 'publishable', origins: ['https://shop.example'], poi: false },
    [SK]: { kind: 'secret', origins: [], poi: true },
  }))
    kvEntries.set(sha(key), JSON.stringify(status))
  const kvReads: string[] = []
  const kv: KvNamespaceLike = { get: async (key) => { kvReads.push(key); return kvEntries.get(key) ?? null } }

  const stored = new Map<string, { body: ArrayBuffer, headers: Headers }>()
  const cache: EdgeCacheLike = {
    match: async (request) => {
      const entry = stored.get(request.url)
      return entry ? new Response(entry.body.slice(0), { headers: entry.headers }) : undefined
    },
    put: async (request, response) => {
      stored.set(request.url, { body: await response.arrayBuffer(), headers: new Headers(response.headers) })
    },
  }

  const forwarded: Request[] = []
  const replays: Request[] = []
  const origin = options.origin ?? (() => Response.json({ results: [{ id: 'a' }, { id: 'b' }] }, {
    headers: {
      'CDN-Cache-Control': 'public, max-age=300',
      'Cache-Tag': 'mapshq-release-r1',
      'Cache-Control': 'private, max-age=60',
      'X-MapsHQ-Release': 'r1',
      'X-MapsHQ-Billable': 'session',
      'X-HQ-Usage': 'meter=sessions; used=1',
      'Access-Control-Allow-Origin': '*',
    },
  }))
  const fetch = async (request: Request): Promise<Response> => {
    if (request.headers.get('x-mapshq-edge') === 'replay') {
      replays.push(request)
      return options.replay?.(request) ?? new Response(null, { status: 204 })
    }
    forwarded.push(request)
    return origin(request)
  }

  const edge = createApiEdge({ cache: () => cache, fetch, now: () => clock })
  const pending: Promise<unknown>[] = []
  const ctx = { waitUntil: (promise: Promise<unknown>) => { pending.push(promise) } }
  const call = async (path: string, headers: Record<string, string> = {}, env = { MAPSHQ_API_KEYS: kv }) => {
    const response = await edge.fetch(new Request(`${API}${path}`, { headers: { 'CF-IPCountry': 'DE', ...headers } }), env, ctx)
    await Promise.all(pending.splice(0))
    return response
  }
  return { call, forwarded, replays, stored, kvReads, advance: (ms: number) => { clock += ms } }
}

const browser = { 'X-MapsHQ-Key': PK, 'Origin': 'https://shop.example' }

describe('the API edge Worker (#62)', () => {
  it('forwards a miss canonically, keeps the shared answer, and answers the repeat at the edge', async () => {
    const t = setup()
    const first = await t.call('/v1/suggest?q=Main+St&session_token=s1', browser)
    expect(first.status).toBe(200)
    expect(first.headers.get('x-mapshq-cache')).toBe('miss')
    expect(first.headers.get('cdn-cache-control')).toBeNull()
    expect(first.headers.get('cache-tag')).toBeNull()
    expect(first.headers.get('x-mapshq-billable')).toBe('session')
    expect(t.forwarded).toHaveLength(1)
    expect(t.forwarded[0]!.url).toBe(`${API}/v1/suggest?q=main+st&session_token=s1`)
    expect(t.stored.size).toBe(1)
    const [cacheUrl, entry] = [...t.stored][0]!
    expect(cacheUrl).toContain('release=r1')
    expect(cacheUrl).toContain('country=DE')
    expect(cacheUrl).not.toContain('session_token')
    expect(entry.headers.get('x-mapshq-billable')).toBeNull()
    expect(entry.headers.get('x-hq-usage')).toBeNull()
    expect(entry.headers.get('cache-tag')).toBe('mapshq-release-r1')

    const second = await t.call('/v1/suggest?q=main%20st&session_token=s1', browser)
    expect(second.status).toBe(200)
    expect(second.headers.get('x-mapshq-cache')).toBe('edge')
    expect(second.headers.get('cache-control')).toBe('private, max-age=60')
    expect(second.headers.get('cache-tag')).toBeNull()
    expect(second.headers.get('x-mapshq-edge-results')).toBeNull()
    expect(second.headers.get('x-mapshq-release')).toBe('r1')
    expect(second.headers.get('access-control-allow-origin')).toBe('*')
    expect(await second.json()).toEqual({ results: [{ id: 'a' }, { id: 'b' }] })
    expect(t.forwarded).toHaveLength(1)

    // The hit is replayed to the origin, which bills it.
    expect(t.replays).toHaveLength(1)
    expect(t.replays[0]!.url).toBe(`${API}/v1/suggest?q=main+st&session_token=s1`)
    expect(t.replays[0]!.headers.get('x-mapshq-key')).toBe(PK)
    expect(t.replays[0]!.headers.get('origin')).toBe('https://shop.example')
    expect(t.replays[0]!.headers.get('x-mapshq-edge-results')).toBe('2')
    expect(t.replays[0]!.headers.get('x-request-id')).toBe(second.headers.get('x-request-id'))
  })

  it('moves a publishable key from the URL to the header', async () => {
    const t = setup()
    await t.call(`/v1/search?q=main&key=${PK}`, { Origin: 'https://shop.example' })
    expect(t.forwarded[0]!.url).toBe(`${API}/v1/search?q=main`)
    expect(t.forwarded[0]!.headers.get('x-mapshq-key')).toBe(PK)
  })

  it('leaves to the origin, untouched, what it cannot answer for', async () => {
    const cases: Array<[string, Record<string, string>]> = [
      ['/v1/suggest?q=main&debug=1', browser], // not cacheable
      ['/v1/suggest?q=main', {}], // no key
      ['/v1/suggest?q=main', { 'X-MapsHQ-Key': 'mapshq_pk_unknown', 'Origin': 'https://shop.example' }], // not in the store
      ['/v1/suggest?q=main', { 'X-MapsHQ-Key': PK, 'Origin': 'https://evil.example' }], // origin not allowed
      ['/v1/suggest?q=main', { 'X-MapsHQ-Key': PK }], // publishable key, no origin
      ['/v1/suggest?q=main', { 'X-MapsHQ-Key': SK, 'Sec-Fetch-Mode': 'cors' }], // secret key in a browser
      ['/v1/suggest?q=cafe&types=poi', browser], // points of interest on a plan without them
    ]
    for (const [path, headers] of cases) {
      const t = setup()
      const response = await t.call(path, headers)
      expect(response.headers.get('x-mapshq-cache')).toBeNull()
      expect(t.forwarded).toHaveLength(1)
      expect(t.forwarded[0]!.url).toBe(`${API}${path}`)
      expect(t.stored.size).toBe(0)
    }
  })

  it('passes everything through without the key store binding or a release', async () => {
    const unbound = setup()
    await unbound.call('/v1/suggest?q=main', browser, {} as never)
    expect(unbound.forwarded[0]!.url).toBe(`${API}/v1/suggest?q=main`)
    expect(unbound.stored.size).toBe(0)

    const noRelease = setup({ release: null })
    const response = await noRelease.call('/v1/suggest?q=main', browser)
    expect(response.headers.get('x-mapshq-cache')).toBeNull()
    expect(noRelease.stored.size).toBe(0)
  })

  it('lets a server use a secret key, and keys points of interest by plan', async () => {
    const t = setup()
    await t.call('/v1/search?q=cafe&types=poi', { 'X-MapsHQ-Key': SK })
    expect(t.stored.size).toBe(1)
    expect([...t.stored.keys()][0]).toContain('poi=1')
  })

  it('stops answering for a key once its expiry passes', async () => {
    const t = setup({ keys: { [PK]: { kind: 'publishable', origins: ['https://shop.example'], poi: false, expires: Date.parse('2026-12-08T12:00:30Z') } } })
    await t.call('/v1/suggest?q=main', browser)
    expect(t.stored.size).toBe(1)
    t.advance(60_000)
    const response = await t.call('/v1/suggest?q=main', browser)
    expect(response.headers.get('x-mapshq-cache')).toBeNull()
    expect(t.replays).toHaveLength(0)
  })

  it('keeps only answers the origin marked as shared, from the live release, without cookies', async () => {
    const answers: Array<[string, Record<string, string>, number]> = [
      ['no edge policy', { 'X-MapsHQ-Release': 'r1' }, 200],
      ['private', { 'CDN-Cache-Control': 'private', 'X-MapsHQ-Release': 'r1' }, 200],
      ['other release', { 'CDN-Cache-Control': 'public, max-age=300', 'X-MapsHQ-Release': 'r0' }, 200],
      ['cookie', { 'CDN-Cache-Control': 'public, max-age=300', 'X-MapsHQ-Release': 'r1', 'Set-Cookie': 'a=b' }, 200],
      ['refusal', { 'CDN-Cache-Control': 'public, max-age=300', 'X-MapsHQ-Release': 'r1' }, 429],
    ]
    for (const [, headers, status] of answers) {
      const t = setup({ origin: () => Response.json({ results: [] }, { status, headers }) })
      const response = await t.call('/v1/suggest?q=main', browser)
      expect(response.status).toBe(status)
      expect(response.headers.get('x-mapshq-cache')).toBe('miss')
      expect(t.stored.size).toBe(0)
    }
    const notJson = setup({ origin: () => new Response('not json', { headers: { 'CDN-Cache-Control': 'public, max-age=300', 'X-MapsHQ-Release': 'r1' } }) })
    await notJson.call('/v1/suggest?q=main', browser)
    expect(notJson.stored.size).toBe(0)
  })

  it('stops answering for a key the origin refuses, until Retry-After', async () => {
    const t = setup({ replay: () => new Response(null, { status: 429, headers: { 'Retry-After': '30' } }) })
    await t.call('/v1/suggest?q=main', browser)
    await t.call('/v1/suggest?q=main', browser) // served at the edge; the replay is refused
    expect(t.replays).toHaveLength(1)
    const refused = await t.call('/v1/suggest?q=main', browser)
    expect(refused.headers.get('x-mapshq-cache')).toBeNull()
    expect(t.forwarded).toHaveLength(2)
    t.advance(31_000)
    const again = await t.call('/v1/suggest?q=main', browser)
    expect(again.headers.get('x-mapshq-cache')).toBe('edge')
  })

  it('looks a revoked key up afresh once its block ends', async () => {
    const t = setup({ replay: () => new Response(null, { status: 401 }) })
    await t.call('/v1/suggest?q=main', browser)
    await t.call('/v1/suggest?q=main', browser)
    const reads = t.kvReads.filter(name => name === sha(PK)).length
    t.advance(61_000)
    await t.call('/v1/suggest?q=main', browser)
    expect(t.kvReads.filter(name => name === sha(PK)).length).toBe(reads + 1)
  })

  it('remembers key statuses and the release for a minute', async () => {
    const t = setup()
    await t.call('/v1/suggest?q=main', browser)
    await t.call('/v1/suggest?q=mai', browser)
    expect(t.kvReads.filter(name => name === sha(PK))).toHaveLength(1)
    expect(t.kvReads.filter(name => name === 'release')).toHaveLength(1)
    t.advance(60_001)
    await t.call('/v1/suggest?q=ma', browser)
    expect(t.kvReads.filter(name => name === sha(PK))).toHaveLength(2)
  })

  it('serves the answer even when the replay cannot reach the origin', async () => {
    const t = setup({ replay: () => { throw new Error('connection refused') } })
    await t.call('/v1/suggest?q=main', browser)
    const hit = await t.call('/v1/suggest?q=main', browser)
    expect(hit.status).toBe(200)
    expect(hit.headers.get('x-mapshq-cache')).toBe('edge')
  })
})

describe('cdnMaxAge', () => {
  it('reads max-age, and nothing from private or no-store', () => {
    expect(cdnMaxAge('public, max-age=300')).toBe(300)
    expect(cdnMaxAge('s-maxage=60')).toBe(60)
    expect(cdnMaxAge('private, max-age=60')).toBe(0)
    expect(cdnMaxAge('no-store')).toBe(0)
    expect(cdnMaxAge(null)).toBe(0)
  })
})
