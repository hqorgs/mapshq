import { beforeAll, describe, expect, it } from 'bun:test'
import TileHealthCheck from '../../app/Models/TileHealthCheck'
import { checkTileFreshness } from '../../app/Tiles/freshness'
import { freshBillingState } from '../fixtures/billing'

function makeFetch(opts: {
  planetDate?: string
  layers?: string[]
  lowBytes?: number
  highBytes?: number
  buildStatus?: { status: string, error?: string }
  tilejsonStatus?: number
}) {
  return async (input: string | URL): Promise<Response> => {
    const url = String(input)
    if (url.endsWith('/tiles.json') || url.includes('/tiles.json?')) {
      if (opts.tilejsonStatus && opts.tilejsonStatus !== 200)
        return new Response('err', { status: opts.tilejsonStatus })
      return new Response(JSON.stringify({
        tilejson: '3.0.0',
        name: 'MapsHQ Planet',
        planet_date: opts.planetDate ?? '2026-12-05',
        tiles: ['https://tiles.mapshq.org/planet/{z}/{x}/{y}.mvt'],
        vector_layers: (opts.layers ?? ['water', 'landcover', 'transportation', 'place']).map(id => ({ id })),
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.includes('build-status.json')) {
      return new Response(JSON.stringify(opts.buildStatus ?? { status: 'ok' }), { status: 200 })
    }
    if (url.includes('/planet/2/'))
      return new Response(new Uint8Array(opts.lowBytes ?? 1200), { status: 200 })
    if (url.includes('/planet/12/'))
      return new Response(new Uint8Array(opts.highBytes ?? 4500), { status: 200 })
    return new Response('not found', { status: 404 })
  }
}

beforeAll(async () => {
  await freshBillingState()
})

describe('tile freshness and build-failure monitoring (#170)', () => {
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
})
