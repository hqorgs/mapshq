import type { Admission } from '@stacksjs/hq/meter'
import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { nextPeriodStart } from '@stacksjs/hq/meter'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { routingEngine } from '../../Support/Routing/engine'
import { parsePointList, parseProfile } from '../../Support/Routing/params'

interface MatrixRequest {
  _maps?: MapsKeyContext
  _billableQuantity?: number
  _admitQuantity?: (quantity: number) => Promise<Admission>
}

/**
 * `POST /v1/matrix` (#174): travel time and distance matrices between origins
 * and destinations, returning `ts-maps` `MatrixResult` (`durations`, `distances`),
 * metered per matrix element (`origins.length * destinations.length`) and
 * admitted against quota before calling the routing engine.
 */
export default new Action({
  name: 'MatrixAction',
  description: 'Compute travel time and distance matrices between origins and destinations',
  method: 'POST',

  responses: {
    200: { description: 'MatrixResult with origin-by-destination durations and/or distances' },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'quota_exceeded', 'unprocessable', 'unavailable', 'internal_error'),
  },

  async handle(request) {
    try {
      const req = request as unknown as MatrixRequest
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

      const origins = parsePointList(body.origins, 'origins', 1, 100)
      const destinations = parsePointList(body.destinations, 'destinations', 1, 100)
      const profile = parseProfile(body.profile, 'driving')

      const rawMetric = String(body.metric ?? 'both').trim().toLowerCase()
      if (rawMetric !== 'time' && rawMetric !== 'distance' && rawMetric !== 'both')
        throw invalidParameter('metric', 'metric must be "time", "distance", or "both"')

      const elements = origins.length * destinations.length
      const maxElements = maps.entitlements.matrixElementsPerRequest
      if (elements > maxElements) {
        throw new ApiError(
          'plan_not_entitled',
          `Matrix size ${origins.length}x${destinations.length} (${elements} elements) exceeds the ${maps.entitlements.plan} plan limit of ${maxElements} elements per request`,
          { param: 'origins', upgradeUrl: upgradeUrl() },
        )
      }

      const admission = req._admitQuantity ? await req._admitQuantity(elements) : null
      if (admission && !admission.accept) {
        const resetAt = nextPeriodStart('month', new Date())!
        const remaining = admission.limit === null ? 0 : Math.max(0, admission.limit - admission.used)
        throw new ApiError(
          'quota_exceeded',
          `This ${elements}-element matrix exceeds the ${remaining} remaining requests on the ${maps.entitlements.plan} plan`,
          { upgradeUrl: upgradeUrl(), resetAt, retryAfter: Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000)) },
        )
      }

      const matrix = await routingEngine().matrix({
        origins,
        destinations,
        profile,
        metric: rawMetric,
      })

      req._billableQuantity = elements
      return new Response(JSON.stringify({
        ...matrix,
        elements,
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
