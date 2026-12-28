/**
 * Shared Valhalla routing engine client and response mappers (#172–#180, ADR 0006).
 *
 * Calls the private Valhalla instance over HTTP with AbortSignal timeouts and
 * maps responses directly onto `ts-maps` contracts (`Route`, `RouteStep`,
 * `MatrixResult`, `IsochronePolygon`) so client providers need no translation.
 */

import type { IsochronePolygon, LaneInfo, MatrixResult, Route, RouteStep } from 'ts-maps/services'
import { config } from '@stacksjs/config'
import { ApiError } from '../ApiError'

export type RoutingProfile = 'driving' | 'walking' | 'cycling'
export type LatLngPoint = { lat: number, lng: number }

export interface VoiceInstruction {
  distanceAlongGeometry: number
  announcement: string
}

export interface BannerInstruction {
  distanceAlongGeometry: number
  primary: { text: string, type?: string, modifier?: string }
  secondary?: { text: string }
}

export interface NavigationRouteStep extends RouteStep {
  voiceInstructions?: VoiceInstruction[]
  bannerInstructions?: BannerInstruction[]
}

export interface DirectionsParams {
  waypoints: LatLngPoint[]
  profile: RoutingProfile
  alternatives?: boolean
  language?: string
  departAt?: string
  signal?: AbortSignal
}

export interface MatrixParams {
  origins: LatLngPoint[]
  destinations: LatLngPoint[]
  profile: RoutingProfile
  metric: 'time' | 'distance' | 'both'
  signal?: AbortSignal
}

export interface IsochroneParams {
  center: LatLngPoint
  profile: RoutingProfile
  contours: number[]
  contourMetric: 'time' | 'distance'
  denoise?: number
  generalize?: number
  signal?: AbortSignal
}

export interface MatchParams {
  points: LatLngPoint[]
  profile: RoutingProfile
  timestamps?: number[]
  radiuses?: number[]
  signal?: AbortSignal
}

export interface Tracepoint {
  location: [lng: number, lat: number]
  originalIndex: number
  distanceMeters: number
  name?: string
  matchingsIndex: number
  waypointIndex: number
}

export interface MatchLeg {
  distance: number
  duration: number
  summary?: string
}

export interface MatchingResult {
  geometry: LatLngPoint[]
  distance: number
  duration: number
  confidence: number
  legs: MatchLeg[]
}

export interface MapMatchResponse {
  matchings: MatchingResult[]
  tracepoints: Array<Tracepoint | null>
}

export interface RoutingEngine {
  directions: (params: DirectionsParams) => Promise<Route[]>
  matrix: (params: MatrixParams) => Promise<MatrixResult>
  isochrone: (params: IsochroneParams) => Promise<IsochronePolygon[]>
  match: (params: MatchParams) => Promise<MapMatchResponse>
}

const VALHALLA_COSTING: Record<RoutingProfile, string> = {
  driving: 'auto',
  walking: 'pedestrian',
  cycling: 'bicycle',
}

/** Haversine distance in metres between two WGS84 coordinates. */
export function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const R = 6_371_008.8
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLng = ((b.lng - a.lng) * Math.PI) / 180
  const lat1 = (a.lat * Math.PI) / 180
  const lat2 = (b.lat * Math.PI) / 180
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)))
}

/** Decode Google/Valhalla encoded polyline (default precision 6 for Valhalla). */
export function decodePolyline(encoded: string, precision = 6): LatLngPoint[] {
  const factor = 10 ** precision
  const coords: LatLngPoint[] = []
  let index = 0
  let lat = 0
  let lng = 0
  while (index < encoded.length) {
    let b = 0
    let shift = 0
    let result = 0
    do {
      b = encoded.charCodeAt(index++) - 63
      result |= (b & 0x1F) << shift
      shift += 5
    } while (b >= 0x20 && index < encoded.length)
    lat += (result & 1) !== 0 ? ~(result >> 1) : (result >> 1)

    shift = 0
    result = 0
    do {
      b = encoded.charCodeAt(index++) - 63
      result |= (b & 0x1F) << shift
      shift += 5
    } while (b >= 0x20 && index < encoded.length)
    lng += (result & 1) !== 0 ? ~(result >> 1) : (result >> 1)

    coords.push({ lat: lat / factor, lng: lng / factor })
  }
  return coords
}

/** Encode coordinates into a Google/Valhalla polyline string. */
export function encodePolyline(points: readonly LatLngPoint[], precision = 6): string {
  const factor = 10 ** precision
  let prevLat = 0
  let prevLng = 0
  let out = ''
  const encodeValue = (v: number): void => {
    let val = v < 0 ? ~(v << 1) : (v << 1)
    while (val >= 0x20) {
      out += String.fromCharCode((0x20 | (val & 0x1F)) + 63)
      val >>= 5
    }
    out += String.fromCharCode(val + 63)
  }
  for (const p of points) {
    const lat = Math.round(p.lat * factor)
    const lng = Math.round(p.lng * factor)
    encodeValue(lat - prevLat)
    encodeValue(lng - prevLng)
    prevLat = lat
    prevLng = lng
  }
  return out
}

/** The names ts-maps reads, so that its arrows and spoken text fit each maneuver. */
const MANEUVERS: Record<number, string> = {
  1: 'depart',
  2: 'depart-right',
  3: 'depart-left',
  4: 'arrive',
  5: 'arrive-right',
  6: 'arrive-left',
  7: 'continue',
  8: 'continue',
  9: 'turn-slight-right',
  10: 'turn-right',
  11: 'turn-sharp-right',
  12: 'uturn-right',
  13: 'uturn-left',
  14: 'turn-sharp-left',
  15: 'turn-left',
  16: 'turn-slight-left',
  17: 'on-ramp-straight',
  18: 'on-ramp-right',
  19: 'on-ramp-left',
  20: 'off-ramp-right',
  21: 'off-ramp-left',
  22: 'fork-straight',
  23: 'fork-right',
  24: 'fork-left',
  25: 'merge',
  26: 'roundabout',
  27: 'exit-roundabout',
  37: 'merge-right',
  38: 'merge-left',
}

/** Name an engine's maneuver type for ts-maps. */
export function mapValhallaManeuver(type?: number): string {
  return (type === undefined ? undefined : MANEUVERS[type]) ?? 'continue'
}

/** Map Valhalla maneuver lane metadata into `ts-maps` `LaneInfo[]`. */
function mapValhallaLanes(raw: unknown): LaneInfo[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0)
    return undefined
  return raw.map((entry) => {
    const lane = entry as { directions?: string[], active?: boolean, valid?: boolean }
    return {
      indications: Array.isArray(lane.directions) && lane.directions.length > 0 ? lane.directions : ['none'],
      valid: Boolean(lane.valid ?? lane.active),
      active: lane.active,
    }
  })
}

/** Map a Valhalla trip object into a `ts-maps` `Route` with voice/banner fields (#173, #180). */
export function mapValhallaTrip(trip: Record<string, unknown>): Route {
  const rawLegs = Array.isArray(trip.legs) ? (trip.legs as Array<Record<string, unknown>>) : []
  const allCoords: LatLngPoint[] = []
  const allSteps: NavigationRouteStep[] = []
  const legs: Route[] = []
  let totalDistance = 0
  let totalDuration = 0

  for (const leg of rawLegs) {
    const shape = typeof leg.shape === 'string' ? decodePolyline(leg.shape, 6) : []
    const summary = (leg.summary ?? {}) as { length?: number, time?: number }
    const legDistance = Math.round(Number(summary.length ?? 0) * 1000)
    const legDuration = Math.round(Number(summary.time ?? 0))
    const rawManeuvers = Array.isArray(leg.maneuvers) ? (leg.maneuvers as Array<Record<string, unknown>>) : []

    const legSteps: NavigationRouteStep[] = rawManeuvers.map((m) => {
      const begin = Math.max(0, Number(m.begin_shape_index ?? 0))
      const end = Math.min(shape.length - 1, Math.max(begin, Number(m.end_shape_index ?? begin)))
      const stepGeom = shape.slice(begin, end + 1)
      const stepDist = Math.round(Number(m.length ?? 0) * 1000)
      const stepDur = Math.round(Number(m.time ?? 0))
      const instruction = String(m.instruction ?? 'Continue')
      const streetNames = Array.isArray(m.street_names) ? (m.street_names as string[]) : []
      const maneuver = mapValhallaManeuver(typeof m.type === 'number' ? m.type : undefined)
      const verbalPre = typeof m.verbal_pre_transition_instruction === 'string'
        ? m.verbal_pre_transition_instruction
        : instruction
      const lanes = mapValhallaLanes(m.lanes)
      const step: NavigationRouteStep = {
        distance: stepDist,
        duration: stepDur,
        instruction,
        geometry: stepGeom,
        maneuver,
        ...(streetNames[0] ? { name: streetNames[0] } : {}),
        ...(typeof m.roundabout_exit_count === 'number' ? { exit: m.roundabout_exit_count } : {}),
        ...(lanes ? { lanes } : {}),
        voiceInstructions: [{ distanceAlongGeometry: stepDist, announcement: verbalPre }],
        bannerInstructions: [{
          distanceAlongGeometry: stepDist,
          primary: { text: streetNames[0] ?? instruction, type: maneuver },
          ...(streetNames[1] ? { secondary: { text: streetNames[1] } } : {}),
        }],
      }
      return step
    })

    legs.push({
      distance: legDistance,
      duration: legDuration,
      geometry: shape,
      steps: legSteps,
    })
    totalDistance += legDistance
    totalDuration += legDuration
    if (allCoords.length > 0 && shape.length > 0)
      allCoords.push(...shape.slice(1))
    else
      allCoords.push(...shape)
    allSteps.push(...legSteps)
  }

  return {
    distance: totalDistance,
    duration: totalDuration,
    geometry: allCoords,
    steps: allSteps,
    ...(legs.length > 1 ? { legs } : {}),
  }
}

/** Split a GPS trace into contiguous segments wherever a distance or time gap exceeds configured thresholds (#176). */
export function splitTraceByGaps(
  points: readonly LatLngPoint[],
  timestamps?: readonly number[],
  gapMeters = Number(config.mapshq.routing.matchGapMeters || 1500),
  gapSeconds = Number(config.mapshq.routing.matchGapSeconds || 300),
): Array<{ points: LatLngPoint[], timestamps?: number[], indices: number[] }> {
  if (points.length === 0) return []
  const segments: Array<{ points: LatLngPoint[], timestamps?: number[], indices: number[] }> = []
  let currentPts: LatLngPoint[] = [points[0]!]
  let currentTs: number[] | undefined = timestamps ? [timestamps[0]!] : undefined
  let currentIdx: number[] = [0]

  for (let i = 1; i < points.length; i++) {
    const dist = haversineMeters(points[i - 1]!, points[i]!)
    const dt = timestamps ? Math.abs((timestamps[i] ?? 0) - (timestamps[i - 1] ?? 0)) : 0
    if (dist > gapMeters || (timestamps && dt > gapSeconds)) {
      segments.push({ points: currentPts, timestamps: currentTs, indices: currentIdx })
      currentPts = [points[i]!]
      currentTs = timestamps ? [timestamps[i]!] : undefined
      currentIdx = [i]
    }
    else {
      currentPts.push(points[i]!)
      if (currentTs && timestamps) currentTs.push(timestamps[i]!)
      currentIdx.push(i)
    }
  }
  segments.push({ points: currentPts, timestamps: currentTs, indices: currentIdx })
  return segments
}

interface TraceRoute {
  trip?: Record<string, unknown>
  /** The other routes of a trace that breaks up at gaps. */
  alternates?: Array<{ trip?: Record<string, unknown> }>
}

interface TraceAttributes {
  matched_points?: Array<{ lat?: number, lon?: number, type?: string, distance_from_trace_point?: number, edge_index?: number }>
  edges?: Array<{ names?: string[] }>
}

const TRACE_POINT_FILTERS = {
  action: 'include',
  attributes: ['edge.names', 'matched.point', 'matched.type', 'matched.edge_index', 'matched.distance_from_trace_point'],
}

/** The engine's code for a trace that follows no road. */
const NO_MATCH = 442

/** A request that the engine refused, with the engine's own error code. */
class EngineRefusal extends ApiError {
  constructor(detail: string, readonly engineCode?: number) {
    super('unprocessable', `Routing engine could not compute route: ${detail}`)
  }
}

/** Private HTTP Valhalla routing engine client (ADR 0006). */
export class ValhallaRoutingEngine implements RoutingEngine {
  private readonly baseUrl: string
  private readonly timeoutMs: number
  private readonly fetcher: typeof fetch

  constructor(options?: { baseUrl?: string, timeoutMs?: number, fetcher?: typeof fetch }) {
    this.baseUrl = (options?.baseUrl ?? config.mapshq.routing.url).replace(/\/$/, '')
    this.timeoutMs = options?.timeoutMs ?? Number(config.mapshq.routing.timeoutMs || 8000)
    this.fetcher = options?.fetcher ?? fetch
  }

  private async postJson<T>(endpoint: string, payload: unknown, signal?: AbortSignal): Promise<T> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('Routing engine timeout')), this.timeoutMs)
    const onAbort = () => controller.abort(signal?.reason)
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const res = await this.fetcher(`${this.baseUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        if (res.status >= 400 && res.status < 500)
          throw new EngineRefusal(text.slice(0, 240) || res.statusText, Number(/"error_code"\s*:\s*(\d+)/.exec(text)?.[1]) || undefined)
        throw new ApiError('unavailable', 'Routing engine is temporarily unavailable')
      }
      return await res.json() as T
    }
    catch (error) {
      if (error instanceof ApiError) throw error
      throw new ApiError('unavailable', 'Routing engine is temporarily unavailable')
    }
    finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }

  async directions(params: DirectionsParams): Promise<Route[]> {
    const payload: Record<string, unknown> = {
      locations: params.waypoints.map(p => ({ lat: p.lat, lon: p.lng })),
      costing: VALHALLA_COSTING[params.profile],
      units: 'kilometers',
      language: params.language || 'en-US',
      alternates: params.alternatives ? 2 : 0,
      ...(params.departAt ? { date_time: { type: 1, value: params.departAt } } : {}),
    }
    const data = await this.postJson<{ trip: Record<string, unknown>, alternates?: Array<{ trip: Record<string, unknown> }> }>('/route', payload, params.signal)
    const routes: Route[] = [mapValhallaTrip(data.trip)]
    if (Array.isArray(data.alternates)) {
      for (const alt of data.alternates) {
        if (alt?.trip) routes.push(mapValhallaTrip(alt.trip))
      }
    }
    return routes
  }

  async matrix(params: MatrixParams): Promise<MatrixResult> {
    const payload = {
      sources: params.origins.map(p => ({ lat: p.lat, lon: p.lng })),
      targets: params.destinations.map(p => ({ lat: p.lat, lon: p.lng })),
      costing: VALHALLA_COSTING[params.profile],
      units: 'kilometers',
    }
    const data = await this.postJson<{ sources_to_targets: Array<Array<{ time: number | null, distance: number | null }>> }>('/sources_to_targets', payload, params.signal)
    const rows = data.sources_to_targets ?? []
    const durations: Array<Array<number | null>> = []
    const distances: Array<Array<number | null>> = []
    for (const row of rows) {
      durations.push(row.map(cell => (cell && typeof cell.time === 'number' && Number.isFinite(cell.time) ? Math.round(cell.time) : null)))
      distances.push(row.map(cell => (cell && typeof cell.distance === 'number' && Number.isFinite(cell.distance) ? Math.round(cell.distance * 1000) : null)))
    }
    const result: MatrixResult = {}
    if (params.metric === 'time' || params.metric === 'both')
      result.durations = durations as unknown as number[][]
    if (params.metric === 'distance' || params.metric === 'both')
      result.distances = distances as unknown as number[][]
    return result
  }

  async isochrone(params: IsochroneParams): Promise<IsochronePolygon[]> {
    const payload: Record<string, unknown> = {
      locations: [{ lat: params.center.lat, lon: params.center.lng }],
      costing: VALHALLA_COSTING[params.profile],
      contours: params.contours.map(v => params.contourMetric === 'distance' ? { distance: v / 1000 } : { time: v }),
      polygons: true,
      ...(params.denoise !== undefined ? { denoise: params.denoise } : {}),
      ...(params.generalize !== undefined ? { generalize: params.generalize } : {}),
    }
    const fc = await this.postJson<{ features?: Array<{ properties?: { contour?: number }, geometry?: { type?: string, coordinates?: number[][][] } }> }>('/isochrone', payload, params.signal)
    const polygons: IsochronePolygon[] = []
    for (const feat of fc.features ?? []) {
      const rings = feat.geometry?.coordinates ?? []
      if (rings.length === 0) continue
      const outer = (rings[0] ?? []).map(([lng, lat]) => ({ lat: Number(lat), lng: Number(lng) }))
      const holes = rings.slice(1).map(ring => ring.map(([lng, lat]) => ({ lat: Number(lat), lng: Number(lng) })))
      const rawContour = Number(feat.properties?.contour ?? 0)
      const contour = params.contourMetric === 'distance' ? Math.round(rawContour * 1000) : rawContour
      polygons.push({ geometry: outer, ...(holes.length > 0 ? { holes } : {}), contour })
    }
    return polygons
  }

  async match(params: MatchParams): Promise<MapMatchResponse> {
    const segments = splitTraceByGaps(params.points, params.timestamps)
    const matchings: MatchingResult[] = []
    const tracepoints: Array<Tracepoint | null> = Array.from({ length: params.points.length }, () => null)

    let refusal: ApiError | undefined

    for (const seg of segments) {
      if (seg.points.length < 2) continue
      const payload = {
        shape: seg.points.map((p, idx) => ({
          lat: p.lat,
          lon: p.lng,
          ...(seg.timestamps ? { time: seg.timestamps[idx] } : {}),
          ...(params.radiuses?.[seg.indices[idx]!] !== undefined ? { radius: params.radiuses[seg.indices[idx]!] } : {}),
        })),
        costing: VALHALLA_COSTING[params.profile],
        shape_match: 'map_snap',
        units: 'kilometers',
      }
      // The engine splits a match over two endpoints: /trace_route has the
      // roads and their legs, /trace_attributes has where each point landed.
      let traced: TraceRoute
      let points: TraceAttributes
      try {
        [traced, points] = await Promise.all([
          this.postJson<TraceRoute>('/trace_route', payload, params.signal),
          this.postJson<TraceAttributes>('/trace_attributes', { ...payload, filters: TRACE_POINT_FILTERS }, params.signal),
        ])
      }
      catch (error) {
        // A stretch away from every road leaves its points unmatched.
        if (!(error instanceof EngineRefusal) || error.engineCode !== NO_MATCH) throw error
        refusal = error
        continue
      }

      const matchedPoints = points.matched_points ?? []
      for (const trip of [traced.trip, ...(traced.alternates ?? []).map(a => a.trip)]) {
        if (!trip) continue
        // The first and last location say which points this route covers.
        const locations = Array.isArray(trip.locations) ? (trip.locations as Array<{ original_index?: number }>) : []
        const first = locations[0]?.original_index ?? 0
        const last = locations.at(-1)?.original_index ?? seg.indices.length - 1
        const route = mapValhallaTrip(trip)
        let matchedCount = 0
        for (let j = first; j <= last; j++) {
          const mp = matchedPoints[j]
          if (!mp || mp.type === 'unmatched' || typeof mp.lat !== 'number' || typeof mp.lon !== 'number') continue
          const origIdx = seg.indices[j]!
          const name = mp.edge_index === undefined ? undefined : points.edges?.[mp.edge_index]?.names?.[0]
          tracepoints[origIdx] = {
            location: [mp.lon, mp.lat],
            originalIndex: origIdx,
            distanceMeters: Math.round(mp.distance_from_trace_point ?? haversineMeters(seg.points[j]!, { lat: mp.lat, lng: mp.lon })),
            ...(name ? { name } : {}),
            matchingsIndex: matchings.length,
            waypointIndex: matchedCount++,
          }
        }
        matchings.push({
          geometry: route.geometry as LatLngPoint[],
          distance: route.distance,
          duration: route.duration,
          confidence: Math.round((matchedCount / (last - first + 1)) * 1000) / 1000,
          legs: (route.legs ?? [route]).map(l => ({
            distance: l.distance,
            duration: l.duration,
            ...(l.steps[0]?.name ? { summary: l.steps[0].name } : {}),
          })),
        })
      }
    }

    if (matchings.length === 0 && refusal) throw refusal
    return { matchings, tracepoints }
  }
}

let activeEngine: RoutingEngine | null = null

export function routingEngine(): RoutingEngine {
  return (activeEngine ??= new ValhallaRoutingEngine())
}

export function setRoutingEngine(engine: RoutingEngine | null): void {
  activeEngine = engine
}
