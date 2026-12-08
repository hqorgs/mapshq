import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { flushUsage } from '../../app/Billing/meter'
import { parseMarkers, parsePaths, projectToPixel, renderStaticPng } from '../../app/Static/Renderer'
import { readPngDimensions } from '../../app/Tiles/sprites'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

let key: string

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
})

beforeEach(() => {
  resetThrottle()
})

afterAll(async () => {
  resetThrottle()
  await flushUsage()
})

describe('Static Images API (#165)', () => {
  it('renders deterministic 1x and @2x PNG maps with markers, paths, auto-fit and attribution', async () => {
    const light = await renderStaticPng({
      style: 'light',
      center: { lng: -77.0365, lat: 38.8977 },
      zoom: 12,
      width: 300,
      height: 200,
      pixelRatio: 1,
      markers: parseMarkers(['pin-a+e11d48(-77.0365,38.8977)']),
      paths: parsePaths(['path-3+2563eb(-77.04,38.89;-77.03,38.90)']),
    })
    expect(readPngDimensions(light.png)).toEqual({ width: 300, height: 200 })

    // Marker center pixel must carry the pin colour (or white label dot) and NOT the light background.
    const centerPt = projectToPixel(-77.0365, 38.8977, light.center, light.zoom, 300, 200)
    const ringIdx = (Math.round(centerPt.y) * 300 + Math.round(centerPt.x + 4)) * 4
    expect([light.rgba[ringIdx], light.rgba[ringIdx + 1], light.rgba[ringIdx + 2]]).toEqual([225, 29, 72])

    // Bottom-right attribution pill renders distinct from background.
    const dark = await renderStaticPng({
      style: 'dark',
      center: { lng: -77.0365, lat: 38.8977 },
      zoom: 12,
      width: 300,
      height: 200,
      pixelRatio: 2,
      markers: [],
      paths: [],
    })
    expect(readPngDimensions(dark.png)).toEqual({ width: 600, height: 400 })
    expect(dark.rgba[0]).not.toBe(light.rgba[0])

    // Auto-fit computes center and zoom from markers/paths.
    const auto = await renderStaticPng({
      style: 'light',
      width: 320,
      height: 240,
      pixelRatio: 1,
      markers: parseMarkers(['pin-1+16a34a(-77.05,38.88)', 'pin-2+2563eb(-77.02,38.91)']),
      paths: [],
    })
    expect(auto.center.lng).toBeCloseTo(-77.035, 1)
    expect(auto.zoom).toBeGreaterThan(8)
  })

  it('serves GET /v1/static/{style}/{position}/{size} with ETag caching and rejects invalid or oversized requests', async () => {
    const res = await http.get('/v1/static/light/-77.0365,38.8977,12/400x300.png?marker=pin-a%2Be11d48(-77.0365,38.8977)', {
      headers: { 'X-MapsHQ-Key': key },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('cache-control')).toContain('max-age=86400')
    expect(Number(res.headers.get('content-length'))).toBeGreaterThan(100)
    const etag = res.headers.get('etag')!
    expect(etag).toBeTruthy()

    const cached = await http.get('/v1/static/light/-77.0365,38.8977,12/400x300.png?marker=pin-a%2Be11d48(-77.0365,38.8977)', {
      headers: { 'X-MapsHQ-Key': key, 'If-None-Match': etag },
    })
    expect(cached.status).toBe(304)

    // Oversized image refused with 400 invalid_parameter
    const big = await http.get('/v1/static/light/-77.0365,38.8977,12/4000x4000.png', {
      headers: { 'X-MapsHQ-Key': key },
    })
    expect(big.status).toBe(400)
    expect((await big.json() as { code: string }).code).toBe('invalid_parameter')

    // Auto without overlays refused
    const badAuto = await http.get('/v1/static/light/auto/400x300.png', {
      headers: { 'X-MapsHQ-Key': key },
    })
    expect(badAuto.status).toBe(400)
  })
})
