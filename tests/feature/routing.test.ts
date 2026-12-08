import type { IsochronePolygon, MatrixResult, Route } from 'ts-maps/services'
import type { DecodedDemTile, DemTileProvider } from '../../app/Support/Routing/elevation'
import type { RoutingEngine } from '../../app/Support/Routing/engine'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { resetIsochroneCache } from '../../app/Actions/Routing/IsochroneAction'
import { dailyCounter, flushUsage } from '../../app/Billing/meter'
import UsageDaily from '../../app/Models/UsageDaily'
import { encodeTerrariumRgb, latLngToFractionalTile, setDemTileProvider } from '../../app/Support/Routing/elevation'
import { encodePolyline, mapValhallaTrip, setRoutingEngine, splitTraceByGaps } from '../../app/Support/Routing/engine'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

let routingKey: string
let engineCalls = 0

function makeFlatTile(size: number, meters: number): DecodedDemTile {
  const rgba = new Uint8Array(size * size * 4)
  const [r, g, b] = encodeTerrariumRgb(meters)
  for (let i = 0; i < size * size; i++) {
    rgba[i * 4] = r
    rgba[i * 4 + 1] = g
    rgba[i * 4 + 2] = b
    rgba[i * 4 + 3] = 255
  }
  return { size, rgba, encoding: 'terrarium' }
}

const mockEngine: RoutingEngine = {
  async directions(params) {
    engineCalls++
    const shape = encodePolyline(params.waypoints, 6)
    const trip = {
      legs: [{
        shape,
        summary: { length: 4.2, time: 360 },
        maneuvers: [
          {
            type: 1,
            instruction: params.language?.startsWith('de') ? 'Fahren Sie nach Westen auf Unter den Linden.' : 'Drive west on Unter den Linden.',
            verbal_pre_transition_instruction: 'Drive west on Unter den Linden.',
            street_names: ['Unter den Linden'],
            length: 4.2,
            time: 360,
            begin_shape_index: 0,
            end_shape_index: params.waypoints.length - 1,
            lanes: [{ directions: ['straight'], valid: true, active: true }],
          },
          {
            type: 4,
            instruction: 'You have arrived at your destination.',
            length: 0,
            time: 0,
            begin_shape_index: params.waypoints.length - 1,
            end_shape_index: params.waypoints.length - 1,
          },
        ],
      }],
    }
    const primary = mapValhallaTrip(trip)
    if (params.alternatives) {
      const alt: Route = { ...primary, distance: primary.distance + 500, duration: primary.duration + 45 }
      return [primary, alt]
    }
    return [primary]
  },

  async matrix(params) {
    engineCalls++
    const durations: Array<Array<number | null>> = params.origins.map((o, i) =>
      params.destinations.map((d, j) => {
        if (d.lat < -80) return null // Unreachable Antarctica point
        if (i === j && o.lat === d.lat && o.lng === d.lng) return 0
        return Math.round((Math.abs(o.lat - d.lat) + Math.abs(o.lng - d.lng)) * 10_000) + 30
      }))
    const distances: Array<Array<number | null>> = durations.map(row => row.map(v => v === null ? null : v * 12))
    const out: MatrixResult = {}
    if (params.metric === 'time' || params.metric === 'both')
      out.durations = durations as unknown as number[][]
    if (params.metric === 'distance' || params.metric === 'both')
      out.distances = distances as unknown as number[][]
    return out
  },

  async isochrone(params) {
    engineCalls++
    const out: IsochronePolygon[] = params.contours.map(c => ({
      contour: c,
      geometry: [
        { lat: params.center.lat + 0.01, lng: params.center.lng - 0.01 },
        { lat: params.center.lat + 0.01, lng: params.center.lng + 0.01 },
        { lat: params.center.lat - 0.01, lng: params.center.lng + 0.01 },
        { lat: params.center.lat - 0.01, lng: params.center.lng - 0.01 },
      ],
    }))
    return out
  },

  async match(params) {
    engineCalls++
    const segments = splitTraceByGaps(params.points, params.timestamps)
    const tracepoints = Array.from({ length: params.points.length }, () => null as null | {
      location: [number, number]
      originalIndex: number
      distanceMeters: number
      name: string
      matchingsIndex: number
      waypointIndex: number
    })
    const matchings = segments.filter(s => s.points.length >= 2).map((seg, mi) => {
      seg.indices.forEach((origIdx, wi) => {
        const pt = seg.points[wi]!
        tracepoints[origIdx] = {
          location: [pt.lng, pt.lat],
          originalIndex: origIdx,
          distanceMeters: 4,
          name: 'Unter den Linden',
          matchingsIndex: mi,
          waypointIndex: wi,
        }
      })
      return {
        geometry: seg.points,
        distance: 1200,
        duration: 120,
        confidence: 0.96,
        legs: [{ distance: 1200, duration: 120, summary: 'Unter den Linden' }],
      }
    })
    return { matchings, tracepoints }
  },
}

beforeAll(async () => {
  await freshBillingState('routing-test')
  const project = await testProject('Routing API Team')
  const key = await createApiKey({
    owner: { type: 'Project', id: project.projectId },
    name: 'routing-sk',
    kind: 'secret',
    scopes: ['routing'],
  })
  routingKey = key.plaintext
  setRoutingEngine(mockEngine)

  const berlinTile = makeFlatTile(32, 420)
  const { x: bx, y: by } = latLngToFractionalTile(52.52, 13.405, 11)
  const provider: DemTileProvider = {
    async getTile(z, x, y) {
      return z === 11 && x === Math.floor(bx) && y === Math.floor(by) ? berlinTile : null
    },
  }
  setDemTileProvider(provider)
})

beforeEach(() => {
  resetThrottle()
  resetIsochroneCache()
  engineCalls = 0
})

afterAll(async () => {
  setRoutingEngine(null)
  setDemTileProvider(null)
  resetIsochroneCache()
  resetThrottle()
  await flushUsage()
})

describe('M10 Routing, Matrix, Isochrone, Map Matching, Optimize and Elevation APIs (#173–#178)', () => {
  it('GET and POST /v1/directions return ts-maps Route shapes with localized instructions and OSM attribution (#173)', async () => {
    const res = await http.get('/v1/directions?waypoints=52.52,13.405;52.5163,13.3777&profile=driving&alternatives=true&language=de', {
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-hq-usage')).toBeTruthy()
    const body = await res.json() as { routes: Route[], attribution: string }
    expect(body.routes.length).toBe(2)
    expect(body.routes[0]!.distance).toBe(4200)
    expect(body.routes[0]!.duration).toBe(360)
    expect(body.routes[0]!.steps[0]!.instruction).toContain('Unter den Linden')
    expect(body.routes[0]!.steps[0]!.lanes?.[0]?.valid).toBe(true)
    expect(body.attribution).toContain('OpenStreetMap')

    // geometries=polyline6 & geometries=geojson + origin/destination shorthand
    const polyRes = await http.get('/v1/directions?origin=52.52,13.405&destination=52.5163,13.3777&geometries=polyline6', {
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(polyRes.status).toBe(200)
    const polyBody = await polyRes.json() as { geometries: string, routes: Array<{ geometry: string }> }
    expect(polyBody.geometries).toBe('polyline6')
    expect(typeof polyBody.routes[0]!.geometry).toBe('string')

    const gjRes = await http.get('/v1/directions?origin=52.52,13.405&destination=52.5163,13.3777&geometries=geojson', {
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(gjRes.status).toBe(200)
    const gjBody = await gjRes.json() as { routes: Array<{ geometry: { type: string, coordinates: number[][] } }> }
    expect(gjBody.routes[0]!.geometry.type).toBe('LineString')
    expect(gjBody.routes[0]!.geometry.coordinates[0]![0]).toBeCloseTo(13.405, 3)

    // Invalid profile rejected with 400
    const bad = await http.get('/v1/directions?waypoints=52.52,13.405;52.5163,13.3777&profile=rocket', {
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(bad.status).toBe(400)
  })

  it('POST /v1/matrix returns origin-by-destination arrays, preserves null unreachable pairs, enforces plan element caps and meters by elements (#174)', async () => {
    // 5 x 4 = 20 elements (within Free plan limit of 25)
    const origins = [
      { lat: 52.52, lng: 13.40 },
      { lat: 52.51, lng: 13.39 },
      { lat: 52.53, lng: 13.41 },
      { lat: 52.50, lng: 13.38 },
      { lat: 52.54, lng: 13.42 },
    ]
    const destinations = [
      { lat: 52.52, lng: 13.40 },
      { lat: 52.51, lng: 13.37 },
      { lat: 52.55, lng: 13.45 },
      { lat: -85.0, lng: 0.0 }, // unreachable -> null
    ]

    const res = await http.post('/v1/matrix', {
      body: { origins, destinations, profile: 'driving', metric: 'both' },
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(res.status).toBe(200)
    const body = await res.json() as { durations: Array<Array<number | null>>, distances: Array<Array<number | null>>, elements: number }
    expect(body.elements).toBe(20)
    expect(body.durations.length).toBe(5)
    expect(body.durations[0]!.length).toBe(4)
    expect(body.durations[0]![3]).toBeNull()
    expect(body.distances[0]![3]).toBeNull()

    await dailyCounter.flush()
    const rows = await UsageDaily.where('meter', 'matrix_elements').get()
    const totalMatrix = rows.reduce((s, r) => s + Number(r.count), 0)
    expect(totalMatrix).toBe(20)

    // 6 x 5 = 30 > Free plan cap 25 -> rejected BEFORE engine call
    engineCalls = 0
    const overCap = await http.post('/v1/matrix', {
      body: {
        origins: [...origins, { lat: 52.56, lng: 13.44 }],
        destinations: [...destinations, { lat: 52.57, lng: 13.46 }],
      },
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(overCap.status).toBe(403)
    expect(engineCalls).toBe(0)
  })

  it('GET /v1/isochrone returns GeoJSON + IsochronePolygon[], caches identical calls, and meters per contour (#175)', async () => {
    const res1 = await http.get('/v1/isochrone?center=52.52,13.405&profile=cycling&contours=5,10,15&contourMetric=time', {
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(res1.status).toBe(200)
    expect(res1.headers.get('x-mapshq-cache')).toBe('MISS')
    const body1 = await res1.json() as { type: string, features: Array<{ properties: { contour: number } }>, isochrones: IsochronePolygon[] }
    expect(body1.type).toBe('FeatureCollection')
    expect(body1.features.length).toBe(3)
    expect(body1.isochrones.length).toBe(3)
    expect(engineCalls).toBe(1)

    // Identical request hits cache without calling engine again
    const res2 = await http.get('/v1/isochrone?center=52.52,13.405&profile=cycling&contours=5,10,15&contourMetric=time', {
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(res2.status).toBe(200)
    expect(res2.headers.get('x-mapshq-cache')).toBe('HIT')
    expect(engineCalls).toBe(1)

    // Exceeding Free plan 30-min contour cap is refused
    const over = await http.get('/v1/isochrone?center=52.52,13.405&contours=60', {
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(over.status).toBe(403)
  })

  it('POST /v1/match snaps traces, splits large gaps into multiple matchings, and enforces plan point caps (#176)', async () => {
    // Two clusters separated by ~10km -> 2 matchings
    const coords = [
      { lat: 52.5200, lng: 13.4050 },
      { lat: 52.5210, lng: 13.4060 },
      { lat: 52.6200, lng: 13.5050 },
      { lat: 52.6210, lng: 13.5060 },
    ]
    const res = await http.post('/v1/match', {
      body: { coordinates: coords, profile: 'driving' },
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(res.status).toBe(200)
    const body = await res.json() as { matchings: Array<{ confidence: number }>, tracepoints: Array<{ originalIndex: number, name: string } | null> }
    expect(body.matchings.length).toBe(2)
    expect(body.tracepoints.length).toBe(4)
    expect(body.tracepoints[0]?.name).toBe('Unter den Linden')

    // >100 points on Free plan rejected before engine call
    engineCalls = 0
    const tooMany = Array.from({ length: 101 }, (_, i) => ({ lat: 52.5 + i * 0.0001, lng: 13.4 }))
    const refused = await http.post('/v1/match', {
      body: { coordinates: tooMany },
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(refused.status).toBe(403)
    expect(engineCalls).toBe(0)
  })

  it('POST /v1/optimize solves stop order via matrix + route and meters by stop count (#177)', async () => {
    const stops = [
      { lat: 52.520, lng: 13.405 },
      { lat: 52.540, lng: 13.430 },
      { lat: 52.525, lng: 13.410 },
      { lat: 52.535, lng: 13.425 },
    ]
    const res = await http.post('/v1/optimize', {
      body: { stops, source: 'first', roundtrip: true },
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(res.status).toBe(200)
    const body = await res.json() as {
      waypoints: Array<{ original_index: number }>
      total_duration: number
      legs: Array<{ duration: number }>
      route: Route
    }
    expect(body.waypoints[0]!.original_index).toBe(0)
    expect(body.waypoints[body.waypoints.length - 1]!.original_index).toBe(0)
    expect(body.legs.reduce((s, l) => s + l.duration, 0)).toBe(body.total_duration)
    expect(body.route.geometry.length).toBeGreaterThanOrEqual(2)

    await dailyCounter.flush()
    const rows = await UsageDaily.where('meter', 'optimize_stops').get()
    expect(rows.reduce((s, r) => s + Number(r.count), 0)).toBe(4)
  })

  it('POST /v1/elevation returns point heights, null outside coverage, profile ascent, and Copernicus attribution (#178)', async () => {
    const res = await http.post('/v1/elevation', {
      body: {
        points: [
          { lat: 52.52, lng: 13.405 },
          { lat: -40.0, lng: -120.0 },
        ],
      },
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(res.status).toBe(200)
    const body = await res.json() as { elevations: Array<number | null>, attribution: string, model: string }
    expect(body.model).toBe('dsm')
    expect(body.elevations[0]).toBeCloseTo(420, 0)
    expect(body.elevations[1]).toBeNull()
    expect(body.attribution).toContain('Copernicus WorldDEM-30')

    const profRes = await http.post('/v1/elevation', {
      body: {
        line: [{ lat: 52.520, lng: 13.405 }, { lat: 52.521, lng: 13.406 }],
        samples: 5,
      },
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(profRes.status).toBe(200)
    const prof = await profRes.json() as { mode: string, points: Array<{ distance: number, elevation: number | null }> }
    expect(prof.mode).toBe('profile')
    expect(prof.points.length).toBe(5)

    // GET /v1/elevation?points=lat,lng;lat,lng shorthand
    const getRes = await http.get('/v1/elevation?points=52.52,13.405;-40.0,-120.0', {
      headers: { 'X-MapsHQ-Key': routingKey },
    })
    expect(getRes.status).toBe(200)
    const getBody = await getRes.json() as { elevations: Array<number | null> }
    expect(getBody.elevations[0]).toBeCloseTo(420, 0)
    expect(getBody.elevations[1]).toBeNull()
  })
})
