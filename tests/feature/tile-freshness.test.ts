import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import TileHealthCheck from '../../app/Models/TileHealthCheck'
import { checkTileFreshness, freshView, responseProblems, tileAlertMail } from '../../app/Tiles/freshness'
import { freshBillingState } from '../fixtures/billing'

function makeFetch(opts: {
  planetDate?: string
  layers?: string[]
  lowBytes?: number
  highBytes?: number
  buildStatus?: { status: string, error?: string }
  tilejsonStatus?: number
  /** How many tiles of the fresh map view answer 500. */
  freshFailures?: number
  /** `Access-Control-Allow-Origin` on TileJSON and tiles; the worker sends `*`. */
  allowOrigin?: string | null
  tileType?: string
  seen?: Array<{ url: string, origin: string | null }>
}) {
  const cors: Record<string, string> = opts.allowOrigin === null ? {} : { 'Access-Control-Allow-Origin': opts.allowOrigin ?? '*' }
  const tileHeaders = { ...cors, 'Content-Type': opts.tileType ?? 'application/vnd.mapbox-vector-tile' }
  let fresh = 0
  return async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input)
    opts.seen?.push({ url, origin: new Headers(init?.headers).get('origin') })
    if (url.endsWith('/tiles.json') || url.includes('/tiles.json?')) {
      if (opts.tilejsonStatus && opts.tilejsonStatus !== 200)
        return new Response('err', { status: opts.tilejsonStatus })
      return new Response(JSON.stringify({
        tilejson: '3.0.0',
        name: 'MapsHQ Planet',
        planet_date: opts.planetDate ?? '2026-12-05',
        tiles: ['https://tiles.mapshq.org/planet/{z}/{x}/{y}.mvt'],
        vector_layers: (opts.layers ?? ['water', 'landcover', 'transportation', 'place']).map(id => ({ id })),
      }), { status: 200, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } })
    }
    if (url.includes('build-status.json')) {
      return new Response(JSON.stringify(opts.buildStatus ?? { status: 'ok' }), { status: 200 })
    }
    if (url.includes('/planet/2/'))
      return new Response(new Uint8Array(opts.lowBytes ?? 1200), { status: 200, headers: tileHeaders })
    if (url.includes('/planet/12/'))
      return new Response(new Uint8Array(opts.highBytes ?? 4500), { status: 200, headers: tileHeaders })
    if (url.includes('/planet/14/')) {
      return fresh++ < (opts.freshFailures ?? 0)
        ? new Response('Tile archive unavailable', { status: 500 })
        : new Response(new Uint8Array(900), { status: 200, headers: tileHeaders })
    }
    return new Response('not found', { status: 404 })
  }
}

beforeAll(async () => {
  await freshBillingState()
})

describe('tile freshness and build-failure monitoring (#170)', () => {
  const configured = config.mapshq.tiles.query.key
  beforeAll(() => {
    config.mapshq.tiles.query.key = 'mapshq_pk_query'
  })
  afterAll(() => {
    config.mapshq.tiles.query.key = configured
  })

  it('raises alerts on stale planet, missing layers, empty sample tiles, and build failures, and clears automatically on recovery', async () => {
    const alerts: Array<{ kind: 'raised' | 'cleared', status: string, reason: string }> = []
    const now = new Date('2026-12-07T12:00:00Z')

    // 1. Healthy baseline
    const ok1 = await checkTileFreshness({
      baseUrl: 'https://tiles.mapshq.org',
      buildStatusUrl: 'https://tiles.mapshq.org/build-status.json',
      now,
      fetchImpl: makeFetch({ planetDate: '2026-12-04' }),
      onAlert: e => { alerts.push(e) },
    })
    expect(ok1.status).toBe('ok')
    expect(ok1.ageDays).toBeLessThan(8)
    expect(ok1.alertState).toBe('none')
    expect(alerts).toHaveLength(0)

    // 2. Stale TileJSON (> 8 days old) raises degraded alert
    const stale = await checkTileFreshness({
      baseUrl: 'https://tiles.mapshq.org',
      buildStatusUrl: 'https://tiles.mapshq.org/build-status.json',
      now,
      fetchImpl: makeFetch({ planetDate: '2026-11-20' }),
      onAlert: e => { alerts.push(e) },
    })
    expect(stale.status).toBe('degraded')
    expect(stale.alertState).toBe('raised')
    expect(alerts.at(-1)).toMatchObject({ kind: 'raised', status: 'degraded' })

    // 3. Recovery automatically clears the alert
    const recovered = await checkTileFreshness({
      baseUrl: 'https://tiles.mapshq.org',
      buildStatusUrl: 'https://tiles.mapshq.org/build-status.json',
      now,
      fetchImpl: makeFetch({ planetDate: '2026-12-06' }),
      onAlert: e => { alerts.push(e) },
    })
    expect(recovered.status).toBe('ok')
    expect(recovered.alertState).toBe('cleared')
    expect(alerts.at(-1)?.kind).toBe('cleared')

    // 4. Missing expected vector layer raises failed alert
    const missingLayer = await checkTileFreshness({
      baseUrl: 'https://tiles.mapshq.org',
      now,
      fetchImpl: makeFetch({ layers: ['water', 'place'] }),
      onAlert: e => { alerts.push(e) },
    })
    expect(missingLayer.status).toBe('failed')
    expect(missingLayer.layersOk).toBe(false)
    expect(missingLayer.alertState).toBe('raised')

    // 5. Empty sample tile and forced build failure both report failed
    const emptyTile = await checkTileFreshness({
      baseUrl: 'https://tiles.mapshq.org',
      now,
      fetchImpl: makeFetch({ highBytes: 0 }),
    })
    expect(emptyTile.status).toBe('failed')
    expect(emptyTile.reason).toContain('0 bytes')

    const buildFail = await checkTileFreshness({
      baseUrl: 'https://tiles.mapshq.org',
      buildStatusUrl: 'https://tiles.mapshq.org/build-status.json',
      now,
      fetchImpl: makeFetch({ buildStatus: { status: 'failed', error: 'planetiler OOM' } }),
    })
    expect(buildFail.status).toBe('failed')
    expect(buildFail.reason).toContain('planetiler OOM')

    // All checks persisted in TileHealthCheck history
    const history = await TileHealthCheck.all()
    expect(history.length).toBeGreaterThanOrEqual(6)
  })

  it('sends the site origin and fails when the answers would be refused by a browser (#107)', async () => {
    const now = new Date('2026-12-07T12:00:00Z')
    const base = { baseUrl: 'https://tiles.mapshq.org', origin: 'https://mapshq.org', now }

    const seen: Array<{ url: string, origin: string | null }> = []
    const ok = await checkTileFreshness({ ...base, fetchImpl: makeFetch({ seen }) })
    expect(ok.status).toBe('ok')
    expect(seen.length).toBe(3 + 16)
    expect(seen.every(r => r.origin === 'https://mapshq.org')).toBe(true)

    const exact = await checkTileFreshness({ ...base, fetchImpl: makeFetch({ allowOrigin: 'https://mapshq.org' }) })
    expect(exact.status).toBe('ok')

    const noCors = await checkTileFreshness({ ...base, fetchImpl: makeFetch({ allowOrigin: null }) })
    expect(noCors.status).toBe('failed')
    expect(noCors.reason).toContain('TileJSON sends no Access-Control-Allow-Origin for https://mapshq.org')

    const foreign = await checkTileFreshness({ ...base, fetchImpl: makeFetch({ allowOrigin: 'https://wildloop.org' }) })
    expect(foreign.status).toBe('failed')
    expect(foreign.reason).toContain('allows origin https://wildloop.org, not https://mapshq.org')

    const html = await checkTileFreshness({ ...base, fetchImpl: makeFetch({ tileType: 'text/html' }) })
    expect(html.status).toBe('failed')
    expect(html.reason).toContain('Low-zoom sample tile has content type text/html')

    const protobuf = await checkTileFreshness({ ...base, fetchImpl: makeFetch({ tileType: 'application/x-protobuf' }) })
    expect(protobuf.status).toBe('ok')
  })

  it('asks with the tilequery key, or the demo key when there is none', async () => {
    const query = config.mapshq.tiles.query as { key: string }
    const demo = config.mapshq.demo as { key: string }
    const before = [query.key, demo.key] as const
    const keysSent = async (): Promise<Set<string | null>> => {
      const seen: Array<{ url: string, origin: string | null }> = []
      await checkTileFreshness({ baseUrl: 'https://tiles.mapshq.org', now: new Date('2026-12-07T12:00:00Z'), fetchImpl: makeFetch({ seen }) })
      const asked = seen.filter(({ url }) => !url.includes('build-status.json'))
      expect(asked).toHaveLength(3 + 16)
      return new Set(asked.map(({ url }) => new URL(url).searchParams.get('key')))
    }
    try {
      demo.key = 'mapshq_pk_demo'
      query.key = ''
      expect(await keysSent()).toEqual(new Set(['mapshq_pk_demo']))
      query.key = 'mapshq_pk_query'
      expect(await keysSent()).toEqual(new Set(['mapshq_pk_query']))
    }
    finally {
      [query.key, demo.key] = before
    }
  })

  it('reports the endpoints that read tiles as off while they have no key (#231)', async () => {
    const check = () => checkTileFreshness({ fetchImpl: makeFetch({}), buildStatusUrl: 'https://tiles.test/build-status.json', now: new Date('2026-12-06T00:00:00Z'), onAlert: () => {} })
    expect((await check()).status).toBe('ok')
    config.mapshq.tiles.query.key = ''
    try {
      expect(await check()).toMatchObject({ status: 'degraded', reason: expect.stringContaining('MAPS_TILEQUERY_KEY is not set') })
    }
    finally {
      config.mapshq.tiles.query.key = 'mapshq_pk_query'
    }
  })

  it('fails when tiles of a view nobody has asked for yet fail, though the fixed samples pass (#238)', async () => {
    const report = await checkTileFreshness({
      baseUrl: 'https://tiles.mapshq.org',
      now: new Date('2026-12-07T12:00:00Z'),
      fetchImpl: makeFetch({ freshFailures: 2 }),
      random: () => 0,
    })
    expect(report).toMatchObject({ status: 'failed', lowZoomBytes: 1200, highZoomBytes: 4500 })
    expect(report.reason).toMatch(/^2 of 16 tiles failed in the map view at 14\/\d+\/\d+: HTTP 500$/)
  })

  it('picks a different view each time, near one of the cities', () => {
    const sample = config.mapshq.tileFreshness.freshSample
    const austin = { ...sample, cities: [{ lon: -97.74, lat: 30.27 }] }
    // The middle of the random range is the city's own tile.
    expect(freshView(austin, () => 0.5)[0]).toEqual({ z: 14, x: 3743, y: 6745 })
    const [first] = freshView(austin, () => 0)
    const [last] = freshView(austin, () => 0.999999)
    expect([last!.x - first!.x, last!.y - first!.y]).toEqual([2 * sample.spread, 2 * sample.spread])
    const view = freshView(sample)
    expect(new Set(view.map(t => `${t.x}/${t.y}`)).size).toBe(sample.size ** 2)
  })

  it('checks headers the way a browser would', () => {
    const res = (headers: Record<string, string>) => new Response('', { headers })
    expect(responseProblems(res({ 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' }), 'https://mapshq.org', ['application/json'])).toEqual([])
    expect(responseProblems(res({ 'Content-Type': 'APPLICATION/JSON; charset=utf-8' }), '', ['application/json'])).toEqual([])
    expect(responseProblems(res({}), 'https://mapshq.org', ['application/json'])).toEqual([
      'sends no Access-Control-Allow-Origin for https://mapshq.org',
      'has content type (none), expected application/json',
    ])
  })

  it('mails ops a distinct subject for failing, stale and recovered tiles', () => {
    expect(tileAlertMail({ kind: 'raised', status: 'failed', reason: 'TileJSON HTTP 500' })).toMatchObject({ subject: 'MapsHQ tiles failing' })
    expect(tileAlertMail({ kind: 'raised', status: 'failed', reason: 'TileJSON HTTP 500' }).body).toContain('TileJSON HTTP 500')
    expect(tileAlertMail({ kind: 'raised', status: 'degraded', reason: 'Planet tiles are 12 days old' }).subject).toBe('MapsHQ tiles stale')
    expect(tileAlertMail({ kind: 'cleared', status: 'ok', reason: 'All passed' }).subject).toBe('MapsHQ tiles recovered')
  })
})
