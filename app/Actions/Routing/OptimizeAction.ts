import type { Admission } from '@stacksjs/hq/meter'
import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { nextPeriodStart } from '@stacksjs/hq/meter'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { routingEngine } from '../../Support/Routing/engine'
import { optimizeRoute } from '../../Support/Routing/optimize'
import { parsePointList, parseProfile } from '../../Support/Routing/params'

interface OptimizeRequest {
  _maps?: MapsKeyContext
  _billableQuantity?: number
  _admitQuantity?: (quantity: number) => Promise<Admission>
}

/**
 * `POST /v1/optimize` (#177): single-vehicle stop ordering (TSP) for up to 25 stops.
 * Fetches the travel-time matrix via the shared routing engine, solves the stop
 * order with `optimizeRoute` (exact Held-Karp <= 12 stops, 2-opt/or-opt above),
 * fetches the final route geometry in the `#173` `Route` shape, and meters per stop.
 */
export default new Action({
  name: 'OptimizeAction',
  description: 'Optimize the visiting order of stops for a single vehicle',
  method: 'POST',

  responses: {
    200: { description: 'Optimized waypoint order, totals, legs and full route geometry' },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'quota_exceeded', 'unprocessable', 'unavailable', 'internal_error'),
  },

  async handle(request) {
    try {
      const req = request as unknown as OptimizeRequest
      const maps = req._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      let body: Record<string, unknown>
      try {
        const parsed = await request.json()
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          throw new ApiError('unprocessable', 'Request body must be a JSON object')
        body = parsed as Record<string, unknown>
      }
      catch (err) {
        if (err instanceof ApiError) throw err
        throw new ApiError('invalid_parameter', 'Request body must be valid JSON')
      }

      const rawStops = body.stops ?? body.waypoints
      if (!Array.isArray(rawStops))
        throw invalidParameter('stops', 'stops must be an array of coordinates')

      const maxStops = maps.entitlements.optimizeMaxStops
      if (rawStops.length > maxStops) {
        throw new ApiError(
          'plan_not_entitled',
          `Optimization of ${rawStops.length} stops exceeds the ${maps.entitlements.plan} plan limit of ${maxStops} stops`,
          { param: 'stops', upgradeUrl: upgradeUrl() },
        )
      }

      const stops = parsePointList(rawStops, 'stops', 2, maxStops)
      const profile = parseProfile(body.profile, 'driving')

      const source = String(body.source ?? 'first').trim().toLowerCase()
      if (source !== 'first' && source !== 'any')
        throw invalidParameter('source', 'source must be "first" or "any"')

      const destination = String(body.destination ?? 'any').trim().toLowerCase()
      if (destination !== 'last' && destination !== 'any')
        throw invalidParameter('destination', 'destination must be "last" or "any"')

      const roundtrip = body.roundtrip !== undefined ? Boolean(body.roundtrip) : true

      const admission = req._admitQuantity ? await req._admitQuantity(stops.length) : null
      if (admission && !admission.accept) {
        const resetAt = nextPeriodStart('month', new Date())!
        throw new ApiError('quota_exceeded', `Insufficient quota for ${stops.length} optimization stops`, {
          upgradeUrl: upgradeUrl(),
          resetAt,
          retryAfter: Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000)),
        })
      }

      const engine = routingEngine()
      const matrix = await engine.matrix({
        origins: stops,
        destinations: stops,
        profile,
        metric: 'both',
      })

      if (!matrix.durations)
        throw new ApiError('unavailable', 'Routing engine returned no duration matrix')

      let solution
      try {
        solution = optimizeRoute({
          durations: matrix.durations as ReadonlyArray<ReadonlyArray<number | null>>,
          distances: matrix.distances as ReadonlyArray<ReadonlyArray<number | null>> | undefined,
          source,
          destination,
          roundtrip,
        })
      }
      catch (err) {
        throw new ApiError('unprocessable', err instanceof Error ? err.message : 'Unable to optimize stops')
      }

      const orderedPoints = solution.order.map(i => stops[i]!)
      const routes = await engine.directions({ waypoints: orderedPoints, profile })
      const route = routes[0] ?? {
        distance: solution.totalDistance,
        duration: solution.totalDuration,
        geometry: orderedPoints,
        steps: [],
      }

      req._billableQuantity = stops.length
      return new Response(JSON.stringify({
        waypoints: solution.order.map((originalIndex, waypointIndex) => ({
          waypoint_index: waypointIndex,
          original_index: originalIndex,
          location: [stops[originalIndex]!.lng, stops[originalIndex]!.lat],
        })),
        total_duration: solution.totalDuration,
        total_distance: solution.totalDistance,
        legs: solution.legs,
        solver: solution.solver,
        route,
        profile,
        attribution: config.mapshq.routing.attribution,
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
