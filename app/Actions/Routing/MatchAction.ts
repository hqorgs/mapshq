import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { routingEngine } from '../../Support/Routing/engine'
import { parsePointList, parseProfile } from '../../Support/Routing/params'

/**
 * `POST /v1/match` (#176): snap a noisy GPS trace onto the road network,
 * splitting large spatial/temporal gaps into separate matchings and returning
 * per-point `tracepoints[]` (or explicit `null` for unmatched points).
 */
export default new Action({
  name: 'MatchAction',
  description: 'Snap a GPS coordinate trace onto the road network',
  method: 'POST',

  responses: {
    200: { description: 'Matched road path(s), tracepoints, legs and confidence' },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'unprocessable', 'unavailable', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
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

      const rawCoords = body.coordinates ?? body.points
      if (!Array.isArray(rawCoords))
        throw invalidParameter('coordinates', 'coordinates must be an array of points')

      const maxPoints = maps.entitlements.matchPointsPerRequest
      if (rawCoords.length > maxPoints) {
        throw new ApiError(
          'plan_not_entitled',
          `Trace of ${rawCoords.length} points exceeds the ${maps.entitlements.plan} plan limit of ${maxPoints} points per request`,
          { param: 'coordinates', upgradeUrl: upgradeUrl() },
        )
      }

      const points = parsePointList(rawCoords, 'coordinates', 2, maxPoints)
      const profile = parseProfile(body.profile, 'driving')

      let timestamps: number[] | undefined
      if (body.timestamps !== undefined) {
        if (!Array.isArray(body.timestamps) || body.timestamps.length !== points.length)
          throw invalidParameter('timestamps', 'timestamps must match coordinates length')
        timestamps = body.timestamps.map((t, i) => {
          const n = Number(t)
          if (!Number.isFinite(n))
            throw invalidParameter(`timestamps[${i}]`, 'timestamps must be finite Unix epoch seconds')
          return n
        })
      }

      let radiuses: number[] | undefined
      if (body.radiuses !== undefined) {
        if (!Array.isArray(body.radiuses) || body.radiuses.length !== points.length)
          throw invalidParameter('radiuses', 'radiuses must match coordinates length')
        radiuses = body.radiuses.map((r, i) => {
          const n = Number(r)
          if (!Number.isFinite(n) || n <= 0)
            throw invalidParameter(`radiuses[${i}]`, 'radiuses must be positive meters')
          return n
        })
      }

      const result = await routingEngine().match({ points, profile, timestamps, radiuses })
      return new Response(JSON.stringify({
        ...result,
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
