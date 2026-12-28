import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { resolveServerTimeouts } from '@stacksjs/server'
import { http } from '@stacksjs/testing'
import png from '@stacksjs/ts-png'
import { flushUsage } from '../../app/Billing/meter'
import { tileKeyOptions } from '../../app/Commands/MapsTileKey'
import { forgetStaticMaps } from '../../app/Static/cache'
import { creditLayout } from '../../app/Static/draw'
import { lettering } from '../../app/Static/lettering'
import { decodeEncodedPolyline, parseMarkers, parsePaths, parsePositionSpec, parseSizeSpec, projectToPixel, renderStaticPng } from '../../app/Static/Renderer'
import { forgetEdgeTileJson } from '../../app/Tiles/tilejson'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

/**
 * Static maps (#165) against a stand-in tiles Worker that serves one real
 * planet tile, Oakland and its bay at zoom 11 (tests/fixtures/tiles/README.md).
 * tests/fixtures/static holds the reference images; delete one to draw it anew.
 */

const TILE = Bun.file(new URL('../fixtures/tiles/oakland-11-328-791.pbf.gz', import.meta.url))
const OAKLAND = { lng: -122.2585, lat: 37.8025 }
const WATER = { lng: -122.29283, lat: 37.79246 }
const VIEW = { center: OAKLAND, zoom: 11, width: 300, height: 200, pixelRatio: 1 as const, markers: [], paths: [] }

const realFetch = globalThis.fetch
const configured = config.mapshq.tiles.query.key
let tileStatus = 200
let key: string
let keyId = 0

function serveEdge(): void {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (!url.startsWith('https://tiles.mapshq.org/'))
      return realFetch(input, init)
    if (new Headers(init?.headers).get('X-MapsHQ-Key') !== 'mapshq_pk_static_fixture')
      return new Response(null, { status: 401 })
    if (url.endsWith('/tiles.json'))
      return Response.json({ tilejson: '3.0.0', tiles: ['https://tiles.mapshq.org/planet/20261206/{z}/{x}/{y}.pbf'], minzoom: 0, maxzoom: 14 })
    if (tileStatus !== 200)
      return new Response(null, { status: tileStatus })
    return url.endsWith('/11/328/791.pbf') ? new Response(await TILE.bytes()) : new Response(null, { status: 404 })
  }) as typeof fetch
}

const decode = (bytes: Uint8Array): { width: number, height: number, data: Uint8Array } => png.sync.read(Buffer.from(bytes))

function pixel(image: ReturnType<typeof decode>, x: number, y: number): number[] {
  const at = (Math.round(y) * image.width + Math.round(x)) * 4
  return [...image.data.slice(at, at + 3)]
}

/** The share of pixels that differ visibly from the reference image, which is written when absent. */
async function differs(png: Uint8Array, name: string): Promise<number> {
  const file = new URL(`../fixtures/static/${name}.png`, import.meta.url).pathname
  if (!existsSync(file)) {
    expect(process.env.CI).toBeFalsy()
    await Bun.write(file, png)
  }
  const [drawn, reference] = [decode(png), decode(await Bun.file(file).bytes())]
  expect([drawn.width, drawn.height]).toEqual([reference.width, reference.height])
  let changed = 0
  for (let i = 0; i < drawn.data.length; i += 4) {
    if ([0, 1, 2].some(c => Math.abs(drawn.data[i + c]! - reference.data[i + c]!) > 24))
      changed++
  }
  return changed / (drawn.width * drawn.height)
}

async function counted(): Promise<number> {
  await flushUsage()
  const rows = await db.selectFrom('usage_daily').select(['count']).where('api_key_id', '=', keyId).where('meter', '=', 'static_maps').execute() as Array<{ count: number }>
  return rows.reduce((sum, row) => sum + Number(row.count), 0)
}

const ask = (path: string, headers: Record<string, string> = {}) => http.get(`/v1/static/${path}`, { headers: { 'X-MapsHQ-Key': key, ...headers } })

beforeAll(async () => {
  await freshBillingState()
  const { projectId } = await testProject('Static Images Test')
  const created = await createApiKey({
    owner: { type: 'Project', id: projectId },
    name: 'static-key',
    kind: 'secret',
    scopes: ['tiles'],
  })
  key = created.plaintext
  keyId = Number(created.key.id)
})

beforeEach(() => {
  resetThrottle()
  tileStatus = 200
  config.mapshq.tiles.query.key = 'mapshq_pk_static_fixture'
  serveEdge()
})

afterEach(() => {
  globalThis.fetch = realFetch
  forgetEdgeTileJson()
  forgetStaticMaps()
})

afterAll(async () => {
  config.mapshq.tiles.query.key = configured
  resetThrottle()
  await flushUsage()
})

describe('drawing a static map (#165)', () => {
  it('draws the basemap: water, land and labels, in both styles', async () => {
    for (const style of ['light', 'dark'] as const) {
      const map = await renderStaticPng({ ...VIEW, style })
      expect(map.tiles).toBe(1)
      const image = decode(map.png)
      const bay = projectToPixel(WATER.lng, WATER.lat, map.view)
      const [r, , b] = pixel(image, bay.x, bay.y)
      expect(b! - r!).toBeGreaterThan(40)
      expect(await differs(map.png, `oakland-${style}`)).toBeLessThan(0.01)
    }
  })

  it('puts markers and paths where they were asked for, over the map', async () => {
    const map = await renderStaticPng({
      ...VIEW,
      style: 'light',
      pixelRatio: 2,
      markers: parseMarkers(['pin-a+e11d48(-122.2585,37.8025)']),
      paths: parsePaths(['path-4+2563eb(-122.29283,37.79246;-122.2757,37.7998)']),
    })
    const image = decode(map.png)
    expect([image.width, image.height]).toEqual([600, 400])
    const pin = projectToPixel(OAKLAND.lng, OAKLAND.lat, map.view)
    expect(pixel(image, pin.x * 2 + 14, pin.y * 2)).toEqual([225, 29, 72])
    const line = projectToPixel((WATER.lng - 122.2757) / 2, (WATER.lat + 37.7998) / 2, map.view)
    expect(pixel(image, line.x * 2, line.y * 2)).toEqual([37, 99, 235])
    expect(await differs(map.png, 'oakland-overlays@2x')).toBeLessThan(0.01)
  })

  it('fits everything placed on it when no position is given, whatever the size', async () => {
    for (const [width, height] of [[320, 240], [64, 64]] as const) {
      const map = await renderStaticPng({ style: 'light', width, height, pixelRatio: 1, markers: parseMarkers(['-122.29,37.79', '-122.24,37.82']), paths: [] })
      for (const at of [projectToPixel(-122.29, 37.79, map.view), projectToPixel(-122.24, 37.82, map.view)]) {
        expect(at.x).toBeWithin(0, width + 1)
        expect(at.y).toBeWithin(0, height + 1)
      }
    }
  })

  it('credits the data inside the image at every width', () => {
    for (const width of [64, 120, 300, 1280]) {
      const { lines, box: [left, top, right] } = creditLayout(width, 400)
      expect(lines.join(' ')).toBe('© MapsHQ © OpenMapTiles © OpenStreetMap contributors')
      expect(left).toBeGreaterThanOrEqual(0)
      expect(right).toBe(width)
      expect(top).toBeGreaterThan(300)
    }
  })

  it('letters Latin, Greek and Cyrillic, and leaves out a name it has no glyphs for', () => {
    for (const name of ['Straße', 'Αθήνα', 'Београд', 'Łódź'])
      expect(lettering(name, 0, 0, 12)!.width).toBeGreaterThan(20)
    expect(lettering('東京', 0, 0, 12)).toBeNull()
  })

  it('ends a drawing that takes too long, and draws the next one', async () => {
    const { timeoutMs } = config.mapshq.static
    config.mapshq.static.timeoutMs = 1
    try {
      await expect(renderStaticPng({ ...VIEW, style: 'light' })).rejects.toThrow('could not be drawn within')
    }
    finally {
      config.mapshq.static.timeoutMs = timeoutMs
    }
    const next = await Promise.all([1, 2, 3, 4].map(() => renderStaticPng({ ...VIEW, style: 'light' })))
    expect(new Set(next.map(map => map.etag)).size).toBe(1)
  })

  it('does not count the wait for a turn as drawing time', async () => {
    const limits = { ...config.mapshq.static }
    const draw = (width: number) => renderStaticPng({ ...VIEW, style: 'light', width })
    const started = performance.now()
    await draw(301)
    // Room for one drawing after another, but not for all of them.
    config.mapshq.static.timeoutMs = Math.max(400, Math.ceil(performance.now() - started) * 3)
    config.mapshq.static.maxConcurrent = 1
    config.mapshq.static.maxWaiting = 20
    try {
      const maps = await Promise.all(Array.from({ length: 12 }, (_, index) => draw(310 + index)))
      expect(maps.map(map => map.pixelWidth)).toEqual(Array.from({ length: 12 }, (_, index) => 310 + index))
    }
    finally {
      Object.assign(config.mapshq.static, limits)
    }
  })

  it('answers before the server or its proxy would close the connection', () => {
    const { idleTimeout, proxyTimeoutMs } = resolveServerTimeouts(config.server)
    const longest = config.mapshq.static.waitMs + config.mapshq.static.timeoutMs
    expect(longest).toBeLessThan(idleTimeout * 1000)
    expect(longest).toBeLessThan(proxyTimeoutMs)
  })

  it('refuses at once when the line is full, and later when a turn does not come', async () => {
    const limits = { ...config.mapshq.static }
    Object.assign(config.mapshq.static, { maxConcurrent: 1, maxWaiting: 1, waitMs: 1 })
    try {
      const [first, second, third] = await Promise.allSettled([350, 351, 352].map(width => renderStaticPng({ ...VIEW, style: 'light', width })))
      expect(first!.status).toBe('fulfilled')
      for (const refused of [second!, third!]) {
        expect(refused.status).toBe('rejected')
        expect((refused as PromiseRejectedResult).reason).toMatchObject({ code: 'unavailable', message: 'Too many static maps are being drawn', retryAfter: 5 })
      }
    }
    finally {
      Object.assign(config.mapshq.static, limits)
    }
    expect((await renderStaticPng({ ...VIEW, style: 'light' })).tiles).toBe(1)
  })
})

describe('the key the server reads tiles with (#231)', () => {
  it('can be made, and loads tiles and nothing else', async () => {
    const { projectId } = await testProject('Tile key')
    const { key: made } = await createApiKey(tileKeyOptions(projectId))
    expect(made).toMatchObject({ kind: 'publishable', scopes: ['tiles'], allowedOrigins: ['https://mapshq.org', 'https://www.mapshq.org'] })
  })
})

describe('GET /v1/static/{style}/{position}/{size}', () => {
  const PLACE = 'light/-122.2585,37.8025,11'

  it('serves a PNG that revalidates by ETag', async () => {
    const res = await ask(`${PLACE}/400x300.png?marker=pin-a%2Be11d48(-122.2585,37.8025)`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('cache-control')).toContain('max-age=86400')
    const cached = await ask(`${PLACE}/400x300.png?marker=pin-a%2Be11d48(-122.2585,37.8025)`, { 'If-None-Match': res.headers.get('etag')! })
    expect(cached.status).toBe(304)
  })

  it('takes the size as the SDK writes it, without .png', async () => {
    expect(parseSizeSpec('600x400@2x', 1280, 1280)).toEqual({ width: 600, height: 400, pixelRatio: 2 })
    expect(parsePositionSpec(',,')).toBeNull()
    expect(parsePositionSpec('121.02,,11')).toBeNull()
    expect(parsePaths(['path-3+2563eb(-122.29,37.79;-122.27,37.80;)'])[0]?.points).toEqual([
      { lng: -122.29, lat: 37.79 },
      { lng: -122.27, lat: 37.8 },
    ])
    expect(decodeEncodedPolyline('?')).toEqual([])
    expect((await ask(`${PLACE}/100x100%402x`)).status).toBe(200)
  })

  it('draws a map once, and bills every request for it', async () => {
    const before = await counted()
    const together = await Promise.all([1, 2, 3].map(() => ask(`${PLACE}/220x160.png`)))
    expect(together.map(res => res.status)).toEqual([200, 200, 200])
    expect(new Set(together.map(res => res.headers.get('etag'))).size).toBe(1)

    // The tiles are gone, so only a kept image can answer, however it is written.
    tileStatus = 500
    for (const path of [`${PLACE}/220x160.png`, 'LIGHT/-122.25850,37.80250,11.0/220x160']) {
      const again = await ask(path)
      expect(again.status).toBe(200)
      expect(again.headers.get('server-timing')).toContain('static;desc=hit')
      expect(again.headers.get('etag')).toBe(together[0]!.headers.get('etag'))
    }
    expect((await ask(`${PLACE.replace('light', 'dark')}/220x160.png`)).status).toBe(503)
    expect(await counted()).toBe(before + 5)
  })

  it('refuses a size, style or position it cannot draw', async () => {
    for (const path of [`${PLACE}/4000x4000.png`, 'light/auto/400x300.png', 'streets/-122.2585,37.8025,11/400x300.png']) {
      const res = await ask(path)
      expect(res.status).toBe(400)
      expect((await res.json() as { code: string }).code).toBe('invalid_parameter')
    }
  })

  it('answers 503 and bills nothing when the tiles cannot be read', async () => {
    const before = await counted()
    expect((await ask(`${PLACE}/200x200.png`)).status).toBe(200)
    expect(await counted()).toBe(before + 1)

    tileStatus = 500
    const failed = await ask(`${PLACE}/200x201.png`)
    expect(failed.status).toBe(503)
    expect((await failed.json() as { code: string }).code).toBe('unavailable')
    config.mapshq.tiles.query.key = ''
    expect((await ask(`${PLACE}/200x200.png`)).status).toBe(503)
    expect(await counted()).toBe(before + 1)
  })
})
