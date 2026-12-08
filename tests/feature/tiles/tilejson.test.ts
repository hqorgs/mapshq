import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { forgetEdgeTileJson, maxAgeSeconds } from '../../../app/Tiles/tilejson'
import { featureProject } from '../../fixtures/keys'

/**
 * `GET /v1/tiles.json` hands out the tiles Worker's own TileJSON for
 * tiles.mapshq.org (#161): the archive URL, the layers and the MapsHQ
 * branding pass through unchanged, and the tile URLs carry the caller's key.
 */

/** What the Worker serves on tiles.mapshq.org for a key in the header (wildloop cloud/workers/mapshq-tiles.ts). */
const EDGE = {
  tilejson: '3.0.0',
  name: 'MapsHQ',
  description: 'The MapsHQ planet basemap, in the OpenMapTiles schema',
  attribution: '<a href="https://mapshq.org">&copy; MapsHQ</a> &copy; <a href="https://openmaptiles.org/">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  tiles: ['https://tiles.mapshq.org/planet/20261006/{z}/{x}/{y}.pbf'],
  minzoom: 0,
  maxzoom: 15,
  vector_layers: [{ id: 'water', fields: { class: 'String' } }, { id: 'transportation_name', fields: { name: 'String' } }],
}

const realFetch = globalThis.fetch
let edgeCalls: Array<{ url: string, key: string | null }> = []

function serveEdge(answer: (url: string) => Response | Promise<Response>): void {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (!url.startsWith('https://tiles.mapshq.org/'))
      return realFetch(input, init)
    edgeCalls.push({ url, key: new Headers(init?.headers).get('X-MapsHQ-Key') })
    return answer(url)
  }) as typeof fetch
}

const edgeDocument = (): Response => Response.json(EDGE, { headers: { 'Cache-Control': 'public, max-age=60' } })

describe('GET /v1/tiles.json', () => {
  let pubKey = ''
  let otherPubKey = ''
  let secretKey = ''
  let geocodeKey = ''

  beforeAll(async () => {
    await refreshDatabase()
    const project = await featureProject()
    const owner = { type: 'Project', id: project.projectId }
    pubKey = (await createApiKey({ owner, name: 'Tiles web', kind: 'publishable', scopes: ['tiles'], allowedOrigins: ['https://maps.example'] })).plaintext
    otherPubKey = (await createApiKey({ owner, name: 'Tiles app', kind: 'publishable', scopes: ['tiles'], allowedOrigins: ['https://app.example'] })).plaintext
    secretKey = (await createApiKey({ owner, name: 'Tiles server', kind: 'secret', scopes: ['tiles'] })).plaintext
    geocodeKey = (await createApiKey({ owner, name: 'Typeahead', kind: 'publishable', scopes: ['geocode'], allowedOrigins: ['https://app.example'] })).plaintext
  }, 60_000)

  afterEach(() => {
    globalThis.fetch = realFetch
    forgetEdgeTileJson()
    edgeCalls = []
  })

  afterAll(() => {
    globalThis.fetch = realFetch
  })

  it('passes the edge document through with the caller\'s key on every tile URL', async () => {
    serveEdge(edgeDocument)
    const res = await http.get('/v1/tiles.json', { headers: { Origin: 'https://maps.example' }, query: { key: pubKey } })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, max-age=60')
    const json = await res.json() as typeof EDGE

    const { tiles, ...fields } = json
    const { tiles: _edgeTiles, ...edgeFields } = EDGE
    expect(fields).toEqual(edgeFields)
    expect(tiles).toEqual([`https://tiles.mapshq.org/planet/20261006/{z}/{x}/{y}.pbf?key=${encodeURIComponent(pubKey)}`])

    // Fetched with the key in the header, so the edge answers its cacheable, keyless document.
    expect(edgeCalls).toEqual([{ url: 'https://tiles.mapshq.org/tiles.json', key: pubKey }])
  })

  it('shares one edge document between callers for its max-age, and revalidates by ETag', async () => {
    serveEdge(edgeDocument)
    const first = await http.get('/v1/tiles.json', { headers: { 'Origin': 'https://app.example', 'X-MapsHQ-Key': otherPubKey } })
    const etag = first.headers.get('etag')!
    expect(etag).toBeTruthy()
    expect((await first.json() as typeof EDGE).tiles[0]).toEndWith(`?key=${encodeURIComponent(otherPubKey)}`)

    const second = await http.get('/v1/tiles.json', { headers: { Origin: 'https://maps.example' }, query: { key: pubKey } })
    expect((await second.json() as typeof EDGE).tiles[0]).toEndWith(`?key=${encodeURIComponent(pubKey)}`)
    expect(second.headers.get('etag')).not.toBe(etag)

    const unchanged = await http.get('/v1/tiles.json', { headers: { 'Origin': 'https://app.example', 'X-MapsHQ-Key': otherPubKey, 'If-None-Match': `W/${etag}` } })
    expect(unchanged.status).toBe(304)
    expect(edgeCalls).toHaveLength(1)
  })

  it('refuses a secret key, as the edge does, and a key without the tiles scope, before asking the edge', async () => {
    serveEdge(edgeDocument)
    const res = await http.get('/v1/tiles.json', { headers: { 'X-MapsHQ-Key': secretKey } })
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'scope_not_allowed' })
    expect(edgeCalls).toHaveLength(0)

    const noScope = await http.get('/v1/tiles.json', { headers: { 'Origin': 'https://app.example', 'X-MapsHQ-Key': geocodeKey } })
    expect(noScope.status).toBe(403)
    expect(await noScope.json()).toMatchObject({ code: 'scope_not_allowed' })
    expect(edgeCalls).toHaveLength(0)
  })

  it('says a new key has not reached the edge yet, with a retry', async () => {
    serveEdge(() => Response.json({ code: 'invalid_key', status: 401 }, { status: 401, headers: { 'Content-Type': 'application/problem+json' } }))
    const res = await http.get('/v1/tiles.json', { headers: { 'Origin': 'https://app.example', 'X-MapsHQ-Key': otherPubKey } })
    expect(res.status).toBe(503)
    expect(res.headers.get('retry-after')).toBe('60')
    expect(await res.json()).toMatchObject({ code: 'unavailable', detail: expect.stringContaining('not reached the tile service') })
  })

  it('answers unavailable when the edge is down or does not give a TileJSON, and keeps nothing', async () => {
    serveEdge(() => new Response('upstream error', { status: 502 }))
    const down = await http.get('/v1/tiles.json', { headers: { 'Origin': 'https://app.example', 'X-MapsHQ-Key': otherPubKey } })
    expect(down.status).toBe(503)
    expect(down.headers.get('retry-after')).toBe('30')

    serveEdge(() => Response.json({ tilejson: '3.0.0', tiles: [] }))
    const empty = await http.get('/v1/tiles.json', { headers: { 'Origin': 'https://app.example', 'X-MapsHQ-Key': otherPubKey } })
    expect(empty.status).toBe(503)

    serveEdge(() => { throw new TypeError('fetch failed') })
    const unreachable = await http.get('/v1/tiles.json', { headers: { 'Origin': 'https://app.example', 'X-MapsHQ-Key': otherPubKey } })
    expect(unreachable.status).toBe(503)

    serveEdge(edgeDocument)
    const recovered = await http.get('/v1/tiles.json', { headers: { 'Origin': 'https://app.example', 'X-MapsHQ-Key': otherPubKey } })
    expect(recovered.status).toBe(200)
  })

  it('keeps the document only as long as the edge allows', () => {
    expect(maxAgeSeconds('public, max-age=60')).toBe(60)
    expect(maxAgeSeconds(null)).toBe(60)
    expect(maxAgeSeconds('no-store')).toBe(0)
    expect(maxAgeSeconds('private, no-cache')).toBe(0)
    expect(maxAgeSeconds('public, max-age=86400')).toBe(3600)
  })
})
