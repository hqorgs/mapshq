import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { flushUsage } from '../../../app/Billing/meter'
import { forgetEdgeTileJson } from '../../../app/Tiles/tilejson'
import { TILEQUERY_DATASET } from '../../../app/Tiles/tilequery'
import { forgetQueryTiles } from '../../../app/Tiles/TileReader'
import { testKey } from '../../fixtures/keys'

/**
 * `GET /v1/tilequery/{lng},{lat}` (#168) against a stand-in tiles Worker
 * that serves one real planet tile (downtown Oakland and Lake Merritt,
 * tests/fixtures/tiles/README.md) and 404 for every other tile.
 */

const SERVICE_KEY = 'mapshq_pk_tilequery_service_fixture'
const EDGE = {
  tilejson: '3.0.0',
  name: 'MapsHQ',
  tiles: ['https://tiles.mapshq.org/planet/20261206/{z}/{x}/{y}.pbf'],
  minzoom: 0,
  maxzoom: 14,
}
const TILE = Bun.file(new URL('../../fixtures/tiles/oakland-14-2627-6331.pbf.gz', import.meta.url))

const LAKE = '-122.2585,37.8025'
const BESIDE_LAKESIDE_DRIVE = '-122.2621894,37.8054156'

const realFetch = globalThis.fetch
let calls: Array<{ url: string, method: string, key: string | null, range: string | null }> = []
let tileAnswer: (url: string) => Promise<Response> = defaultTiles

async function defaultTiles(url: string): Promise<Response> {
  if (url.endsWith('/planet/20261206/14/2627/6331.pbf'))
    return new Response(await TILE.bytes(), { headers: { 'Content-Type': 'application/vnd.mapbox-vector-tile' } })
  return new Response(null, { status: 404 })
}

function serveEdge(): void {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (!url.startsWith('https://tiles.mapshq.org/'))
      return realFetch(input, init)
    const headers = new Headers(init?.headers)
    calls.push({ url, method: init?.method ?? 'GET', key: headers.get('X-MapsHQ-Key'), range: headers.get('Range') })
    if (url === 'https://tiles.mapshq.org/tiles.json')
      return Response.json(EDGE, { headers: { 'Cache-Control': 'public, max-age=60' } })
    return tileAnswer(url)
  }) as typeof fetch
}

interface Collection {
  type: string
  attribution: string
  features: Array<{ type: string, geometry: { type: string, coordinates: [number, number] }, properties: Record<string, unknown> & { tilequery: { distance: number, geometry: string, layer: string } } }>
}

describe('GET /v1/tilequery/{lng},{lat}', () => {
  let auth: { 'X-MapsHQ-Key': string } = { 'X-MapsHQ-Key': '' }
  let geocodeOnly: { 'X-MapsHQ-Key': string } = { 'X-MapsHQ-Key': '' }
  let keyId = 0
  const configured = config.mapshq.tiles.query.key

  beforeAll(async () => {
    await refreshDatabase()
    auth = (await testKey(['tiles'])).headers
    keyId = Number((await db.selectFrom('api_keys').select('id').orderBy('id', 'desc').limit(1).executeTakeFirst() as { id: number }).id)
    geocodeOnly = (await testKey(['geocode'])).headers
    config.mapshq.tiles.query.key = SERVICE_KEY
  }, 60_000)

  afterEach(() => {
    globalThis.fetch = realFetch
    tileAnswer = defaultTiles
    forgetEdgeTileJson()
    forgetQueryTiles()
    calls = []
  })

  afterAll(() => {
    globalThis.fetch = realFetch
    config.mapshq.tiles.query.key = configured
  })

  const ask = (coordinates: string, query: Record<string, string> = {}, headers: Record<string, string> = auth) =>
    http.get(`/v1/tilequery/${coordinates}`, { query, headers })

  it('puts a point in Lake Merritt in a water lake at distance zero', async () => {
    serveEdge()
    const res = await ask(LAKE)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toStartWith('application/geo+json')
    expect(res.headers.get('x-mapshq-tileset')).toBe('planet/20261206')
    expect(res.headers.get('x-mapshq-tile-zoom')).toBe('14')
    const body = await res.json() as Collection
    expect(body.type).toBe('FeatureCollection')
    expect(body.attribution).toBe(TILEQUERY_DATASET.attribution)
    expect(body.features[0]).toMatchObject({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [-122.2585, 37.8025] },
      properties: { class: 'lake', tilequery: { distance: 0, geometry: 'polygon', layer: 'water' } },
    })
  })

  it('finds the road beside a point within the radius, at a plausible distance', async () => {
    serveEdge()
    const res = await ask(BESIDE_LAKESIDE_DRIVE, { radius: '25', limit: '50', layers: 'transportation_name' })
    expect(res.status).toBe(200)
    const { features } = await res.json() as Collection
    expect(features.length).toBeGreaterThan(0)
    expect(features.every(f => f.properties.tilequery.layer === 'transportation_name')).toBe(true)
    const road = features.find(f => f.properties.name === 'Lakeside Drive')!
    expect(road.properties.tilequery.distance).toBeGreaterThan(0)
    expect(road.properties.tilequery.distance).toBeLessThan(25)
    // Nearest first.
    const distances = features.map(f => f.properties.tilequery.distance)
    expect(distances).toEqual([...distances].sort((a, b) => a - b))
  })

  it('filters by geometry type and stops at limit', async () => {
    serveEdge()
    const lines = await (await ask(BESIDE_LAKESIDE_DRIVE, { radius: '50', geometry: 'linestring', limit: '3' })).json() as Collection
    expect(lines.features).toHaveLength(3)
    expect(lines.features.every(f => f.properties.tilequery.geometry === 'linestring')).toBe(true)
  })

  it('reads the neighbouring tiles a radius reaches, only with GETs, and keeps decoded tiles', async () => {
    serveEdge()
    // 2627/6331's west edge is at -122.2778; 10 m inside it, a 50 m radius reaches 2626/6331.
    const res = await ask('-122.27765,37.8000', { radius: '50' })
    expect(res.status).toBe(200)
    const tileCalls = calls.filter(c => c.url.endsWith('.pbf'))
    expect(tileCalls.map(c => c.url.replace('https://tiles.mapshq.org/planet/20261206/', '')).sort()).toEqual(['14/2626/6331.pbf', '14/2627/6331.pbf'])
    expect(calls.every(c => c.method === 'GET' && c.key === SERVICE_KEY && c.range === null)).toBe(true)

    await ask('-122.27765,37.8000', { radius: '50' })
    expect(calls.filter(c => c.url.endsWith('.pbf'))).toHaveLength(2)
  })

  it('answers an empty collection where the archive has no tile', async () => {
    serveEdge()
    const res = await ask('-140,10')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ type: 'FeatureCollection', features: [], attribution: TILEQUERY_DATASET.attribution })
  })

  it('refuses bad parameters by name, before reading any tile', async () => {
    serveEdge()
    for (const [coordinates, query, param] of [
      ['-122.2585', {}, 'coordinates'],
      ['-190,37.8', {}, 'coordinates'],
      ['-122.2,95', {}, 'coordinates'],
      [LAKE, { radius: '1001' }, 'radius'],
      [LAKE, { radius: '-1' }, 'radius'],
      [LAKE, { limit: '0' }, 'limit'],
      [LAKE, { limit: '51' }, 'limit'],
      [LAKE, { limit: '2.5' }, 'limit'],
      [LAKE, { layers: 'water;drop' }, 'layers'],
      [LAKE, { geometry: 'multipolygon' }, 'geometry'],
      [LAKE, { dedupe: 'maybe' }, 'dedupe'],
    ] as const) {
      const res = await ask(coordinates, query)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ code: 'invalid_parameter', param })
    }
    expect(calls).toHaveLength(0)
  })

  it('needs a key with the tiles scope', async () => {
    serveEdge()
    const res = await ask(LAKE, {}, geocodeOnly)
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'scope_not_allowed' })
  })

  it('answers unavailable without a service key, or when the tile service fails', async () => {
    serveEdge()
    config.mapshq.tiles.query.key = ''
    try {
      const res = await ask(LAKE)
      expect(res.status).toBe(503)
      expect(res.headers.get('retry-after')).toBe('300')
    }
    finally {
      config.mapshq.tiles.query.key = SERVICE_KEY
    }

    tileAnswer = async () => new Response('upstream error', { status: 502 })
    const down = await ask(LAKE)
    expect(down.status).toBe(503)
    expect(await down.json()).toMatchObject({ code: 'unavailable' })
  })

  it('lists the tiles on /v1/attribution while tilequery is configured, with the build once read', async () => {
    serveEdge()
    type Datasets = { datasets: Array<Record<string, string>> }
    const before = await (await http.get('/v1/attribution', { headers: geocodeOnly })).json() as Datasets
    expect(before.datasets).toContainEqual(expect.objectContaining({ slug: 'planet-tiles', endpoint: '/v1/tilequery/{lng},{lat}', licenseSpdx: 'ODbL-1.0' }))
    expect(before.datasets.find(d => d.slug === 'planet-tiles')).not.toHaveProperty('version')

    await ask(LAKE)
    const after = await (await http.get('/v1/attribution', { headers: geocodeOnly })).json() as Datasets
    expect(after.datasets.find(d => d.slug === 'planet-tiles')).toMatchObject({ version: 'planet/20261206' })

    config.mapshq.tiles.query.key = ''
    try {
      const off = await (await http.get('/v1/attribution', { headers: geocodeOnly })).json() as Datasets
      expect(off.datasets.some(d => d.slug === 'planet-tiles')).toBe(false)
    }
    finally {
      config.mapshq.tiles.query.key = SERVICE_KEY
    }
  })

  it('bills one tilequery_requests per answer, nothing for a refusal', async () => {
    serveEdge()
    await flushUsage()
    const before = await counted(keyId)
    await ask(LAKE)
    await ask(BESIDE_LAKESIDE_DRIVE, { radius: '10' })
    await ask(LAKE, { radius: '5000' })
    await flushUsage()
    expect(await counted(keyId)).toBe(before + 2)
  })
})

async function counted(keyId: number): Promise<number> {
  const rows = await db.selectFrom('usage_daily').select(['count']).where('api_key_id', '=', keyId).where('meter', '=', 'tilequery_requests').execute() as Array<{ count: number }>
  return rows.reduce((n, r) => n + Number(r.count), 0)
}
