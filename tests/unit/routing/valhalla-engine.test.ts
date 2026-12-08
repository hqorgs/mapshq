import { describe, expect, it } from 'bun:test'
import { ApiError } from '../../../app/Support/ApiError'
import {
  decodePolyline,
  encodePolyline,
  mapValhallaManeuver,
  ValhallaRoutingEngine,
} from '../../../app/Support/Routing/engine'

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : (input instanceof URL ? input.toString() : input.url)
    return await handler(url, init)
  }) as unknown as typeof fetch
}

describe('ValhallaRoutingEngine HTTP client & polyline codec (#173–#176)', () => {
  it('encodes and decodes precision-6 polylines accurately', () => {
    const pts = [
      { lat: 52.520008, lng: 13.404954 },
      { lat: 52.516275, lng: 13.377704 },
      { lat: -33.86882, lng: 151.209296 },
    ]
    const encoded = encodePolyline(pts, 6)
    const decoded = decodePolyline(encoded, 6)
    expect(decoded.length).toBe(pts.length)
    for (let i = 0; i < pts.length; i++) {
      expect(decoded[i]!.lat).toBeCloseTo(pts[i]!.lat, 5)
      expect(decoded[i]!.lng).toBeCloseTo(pts[i]!.lng, 5)
    }
  })

  it('maps Valhalla maneuver integers to ts-maps maneuver strings', () => {
    expect(mapValhallaManeuver(1)).toBe('depart')
    expect(mapValhallaManeuver(4)).toBe('arrive')
    expect(mapValhallaManeuver(10)).toBe('turn-right')
    expect(mapValhallaManeuver(15)).toBe('turn-left')
    expect(mapValhallaManeuver(26)).toBe('roundabout')
    expect(mapValhallaManeuver(999)).toBe('continue')
  })

  it('calls /route and maps primary + alternate trips with lanes and voice/banner instructions', async () => {
    const shape = encodePolyline([
      { lat: 52.52, lng: 13.405 },
      { lat: 52.5163, lng: 13.3777 },
    ], 6)

    const engine = new ValhallaRoutingEngine({
      baseUrl: 'http://valhalla.internal:8002',
      fetcher: mockFetch(async (url, init) => {
        expect(url).toBe('http://valhalla.internal:8002/route')
        const body = JSON.parse(String(init?.body)) as { costing: string, alternates: number }
        expect(body.costing).toBe('bicycle')
        expect(body.alternates).toBe(2)
        return new Response(JSON.stringify({
          trip: {
            legs: [{
              shape,
              summary: { length: 2.5, time: 420 },
              maneuvers: [{
                type: 10,
                instruction: 'Turn right onto Unter den Linden',
                verbal_pre_transition_instruction: 'In 100 meters, turn right onto Unter den Linden',
                street_names: ['Unter den Linden', 'B2'],
                length: 2.5,
                time: 420,
                begin_shape_index: 0,
                end_shape_index: 1,
                lanes: [{ directions: ['right'], active: true, valid: true }],
              }],
            }],
          },
          alternates: [{
            trip: {
              legs: [{ shape, summary: { length: 3.1, time: 480 }, maneuvers: [] }],
            },
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }),
    })

    const routes = await engine.directions({
      waypoints: [{ lat: 52.52, lng: 13.405 }, { lat: 52.5163, lng: 13.3777 }],
      profile: 'cycling',
      alternatives: true,
    })
    expect(routes).toHaveLength(2)
    expect(routes[0]!.distance).toBe(2500)
    expect(routes[0]!.duration).toBe(420)
    expect(routes[0]!.steps[0]!.maneuver).toBe('turn-right')
    expect(routes[0]!.steps[0]!.lanes?.[0]?.valid).toBe(true)
    expect(routes[1]!.distance).toBe(3100)
  })

  it('calls /sources_to_targets and preserves null unreachable matrix cells', async () => {
    const engine = new ValhallaRoutingEngine({
      baseUrl: 'http://valhalla.internal:8002',
      fetcher: mockFetch(async (url) => {
        expect(url).toBe('http://valhalla.internal:8002/sources_to_targets')
        return new Response(JSON.stringify({
          sources_to_targets: [
            [{ time: 0, distance: 0 }, { time: 300.4, distance: 4.25 }, { time: null, distance: null }],
          ],
        }), { status: 200 })
      }),
    })

    const res = await engine.matrix({
      origins: [{ lat: 52.52, lng: 13.405 }],
      destinations: [{ lat: 52.52, lng: 13.405 }, { lat: 52.51, lng: 13.37 }, { lat: -80, lng: 0 }],
      profile: 'driving',
      metric: 'both',
    })
    expect(res.durations).toEqual([[0, 300, null] as unknown as number[]])
    expect(res.distances).toEqual([[0, 4250, null] as unknown as number[]])
  })

  it('calls /isochrone and converts distance contours + holes properly', async () => {
    const engine = new ValhallaRoutingEngine({
      baseUrl: 'http://valhalla.internal:8002',
      fetcher: mockFetch(async (url) => {
        expect(url).toBe('http://valhalla.internal:8002/isochrone')
        return new Response(JSON.stringify({
          features: [{
            properties: { contour: 5 }, // km
            geometry: {
              type: 'Polygon',
              coordinates: [
                [[13.3, 52.4], [13.5, 52.4], [13.5, 52.6], [13.3, 52.4]],
                [[13.38, 52.48], [13.42, 52.48], [13.42, 52.52], [13.38, 52.48]],
              ],
            },
          }],
        }), { status: 200 })
      }),
    })

    const polys = await engine.isochrone({
      center: { lat: 52.52, lng: 13.405 },
      profile: 'walking',
      contours: [5000],
      contourMetric: 'distance',
    })
    expect(polys).toHaveLength(1)
    expect(polys[0]!.contour).toBe(5000)
    expect(polys[0]!.holes).toHaveLength(1)
  })

  it('calls /trace_route and maps matched & unmatched tracepoints with confidence', async () => {
    const shape = encodePolyline([{ lat: 52.52, lng: 13.405 }, { lat: 52.521, lng: 13.406 }], 6)
    const engine = new ValhallaRoutingEngine({
      baseUrl: 'http://valhalla.internal:8002',
      fetcher: mockFetch(async (url) => {
        expect(url).toBe('http://valhalla.internal:8002/trace_route')
        return new Response(JSON.stringify({
          trip: { legs: [{ shape, summary: { length: 0.2, time: 20 }, maneuvers: [] }] },
          matched_points: [
            { lat: 52.52, lon: 13.405, type: 'matched', distance_from_trace_point: 3.2, street_name: 'Friedrichstraße' },
            { type: 'unmatched' },
          ],
        }), { status: 200 })
      }),
    })

    const matched = await engine.match({
      points: [{ lat: 52.52, lng: 13.405 }, { lat: 52.521, lng: 13.406 }],
      profile: 'driving',
    })
    expect(matched.matchings).toHaveLength(1)
    expect(matched.matchings[0]!.confidence).toBe(0.5)
    expect(matched.tracepoints[0]?.name).toBe('Friedrichstraße')
    expect(matched.tracepoints[1]).toBeNull()
  })

  it('maps 4xx to unprocessable, 5xx to unavailable, and timeout abort to unavailable', async () => {
    const err400 = new ValhallaRoutingEngine({
      baseUrl: 'http://valhalla.internal:8002',
      fetcher: mockFetch(async () => new Response('No suitable edges near location', { status: 400 })),
    })
    try {
      await err400.directions({ waypoints: [{ lat: 0, lng: 0 }, { lat: 1, lng: 1 }], profile: 'driving' })
      expect.unreachable()
    }
    catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).code).toBe('unprocessable')
    }

    const err502 = new ValhallaRoutingEngine({
      baseUrl: 'http://valhalla.internal:8002',
      fetcher: mockFetch(async () => new Response('Bad Gateway', { status: 502 })),
    })
    try {
      await err502.directions({ waypoints: [{ lat: 0, lng: 0 }, { lat: 1, lng: 1 }], profile: 'driving' })
      expect.unreachable()
    }
    catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).code).toBe('unavailable')
    }

    const timedOut = new ValhallaRoutingEngine({
      baseUrl: 'http://valhalla.internal:8002',
      timeoutMs: 25,
      fetcher: mockFetch(async (_url, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })),
    })
    try {
      await timedOut.directions({ waypoints: [{ lat: 0, lng: 0 }, { lat: 1, lng: 1 }], profile: 'driving' })
      expect.unreachable()
    }
    catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).code).toBe('unavailable')
    }
  })
})
