import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { flushUsage } from '../../app/Billing/meter'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

let pubKey: string
let secKey: string

beforeAll(async () => {
  await freshBillingState('terrain-test')
  const project = await testProject('Terrain Test Team')
  const pk = await createApiKey({ owner: { type: 'Project', id: project.projectId }, name: 'pk-tiles', kind: 'publishable', scopes: ['tiles'], allowedOrigins: ['https://example.test'] })
  const sk = await createApiKey({ owner: { type: 'Project', id: project.projectId }, name: 'sk-tiles', kind: 'secret', scopes: ['tiles'] })
  pubKey = pk.plaintext
  secKey = sk.plaintext
})

beforeEach(() => {
  resetThrottle()
})

afterAll(async () => {
  resetThrottle()
  await flushUsage()
})

describe('terrain TileJSON endpoint and optional style terrain source (#166)', () => {
  it('returns Terrarium TileJSON with Copernicus attribution and caller publishable key, supports ETag/304, and rejects secret keys', async () => {
    const secretRes = await http.get('/v1/terrain.json', { headers: { 'X-MapsHQ-Key': secKey } })
    expect(secretRes.status).toBe(403)

    const res = await http.get('/v1/terrain.json', { headers: { 'X-MapsHQ-Key': pubKey, 'Origin': 'https://example.test' } })
    expect(res.status).toBe(200)
    const doc = await res.json() as {
      tilejson: string
      encoding: string
      tileSize: number
      maxzoom: number
      attribution: string
      tiles: string[]
    }
    expect(doc.tilejson).toBe('3.0.0')
    expect(doc.encoding).toBe('terrarium')
    expect(doc.tileSize).toBe(512)
    expect(doc.maxzoom).toBe(11)
    expect(doc.attribution).toContain('Copernicus WorldDEM-30')
    expect(doc.tiles[0]).toContain('tiles.mapshq.org/terrain/{z}/{x}/{y}.png')
    expect(doc.tiles[0]).toContain(encodeURIComponent(pubKey))

    const etag = res.headers.get('etag')
    expect(etag).toBeTruthy()
    const notMod = await http.get('/v1/terrain.json', {
      headers: { 'X-MapsHQ-Key': pubKey, 'Origin': 'https://example.test', 'If-None-Match': etag! },
    })
    expect(notMod.status).toBe(304)
  })

  it('attaches raster-dem terrain source to hosted styles when terrain=true is requested', async () => {
    const res = await http.get('/v1/styles/light.json?terrain=true', { headers: { 'X-MapsHQ-Key': pubKey, 'Origin': 'https://example.test' } })
    expect(res.status).toBe(200)
    const style = await res.json() as {
      sources: Record<string, { type: string, url?: string, encoding?: string }>
      terrain?: { source: string, exaggeration: number }
    }
    expect(style.sources['mapshq-terrain']?.type).toBe('raster-dem')
    expect(style.sources['mapshq-terrain']?.encoding).toBe('terrarium')
    expect(style.sources['mapshq-terrain']?.url).toContain('/v1/terrain.json')
    expect(style.terrain?.source).toBe('mapshq-terrain')
  })
})
