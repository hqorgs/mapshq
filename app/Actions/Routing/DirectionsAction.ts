import type { EndpointMeter } from '../../Billing/meter'
import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import type { BillableUnit } from '../../Search/Session'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { encodePolyline, routingEngine, type LatLngPoint } from '../../Support/Routing/engine'
import { parsePointList, parseProfile } from '../../Support/Routing/params'
import { touchNavigationSession } from '../../Support/Routing/session'

interface DirectionsRequest {
  _maps?: MapsKeyContext
  _billable?: BillableUnit
  _billableMeter?: EndpointMeter
}

/**
 * `GET /v1/directions` and `POST /v1/directions` (#173, #180):
 * driving, walking and cycling routes matching `ts-maps` `Route` & `RouteStep`.
 *
 * When a `session_token` is supplied for turn-by-turn navigation (#180),
 * the initial request opens a `navigation` session (billed once under `sessions`)
 * and subsequent reroutes within the session incur zero additional charges.
 */
export default new Action({
  name: 'DirectionsAction',
  description: 'Compute driving, walking or cycling directions between 2 to 25 waypoints',
  method: 'GET',

  responses: {
    200: { description: 'Routes matching ts-maps Route/RouteStep contracts with OSM attribution' },
    ...problemResponses('invalid_parameter', 'unprocessable', 'rate_limited', 'quota_exceeded', 'unavailable', 'internal_error'),
  },

  async handle(request) {
    try {
      const req = request as unknown as DirectionsRequest
      const maps = req._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      let rawWaypoints: unknown
      let rawProfile: unknown
      let alternatives = false
      let language = 'en-US'
      let departAt: string | undefined
      let sessionToken: string | undefined
      let geometries: 'points' | 'polyline6' | 'geojson' = 'points'

      if (request.method === 'POST') {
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
        rawWaypoints = body.waypoints ?? (body.origin && body.destination ? [body.origin, body.destination] : undefined)
        rawProfile = body.profile
        alternatives = body.alternatives === true || body.alternatives === 'true'
        if (typeof body.language === 'string' && body.language.trim())
          language = body.language.trim().slice(0, 35)
        if (typeof body.departAt === 'string' && body.departAt.trim())
          departAt = body.departAt.trim()
        if (typeof body.session_token === 'string' && body.session_token.trim())
          sessionToken = body.session_token.trim()
        if (typeof body.geometries === 'string' && body.geometries.trim()) {
          const g = body.geometries.trim().toLowerCase()
          if (g !== 'points' && g !== 'polyline6' && g !== 'geojson')
            throw invalidParameter('geometries', 'geometries must be "points", "polyline6", or "geojson"')
          geometries = g
        }
      }
      else {
        const origin = request.get('origin')
        const destination = request.get('destination')
        rawWaypoints = request.get('waypoints') ?? (origin && destination ? `${origin};${destination}` : undefined)
        rawProfile = request.get('profile')
        const rawAlt = request.get('alternatives')
        alternatives = rawAlt === 'true' || rawAlt === '1'
        const rawLang = request.get('language')
        if (typeof rawLang === 'string' && rawLang.trim())
          language = rawLang.trim().slice(0, 35)
        const rawDepart = request.get('departAt') ?? request.get('depart_at')
        if (typeof rawDepart === 'string' && rawDepart.trim())
          departAt = rawDepart.trim()
        const rawToken = request.get('session_token')
        if (typeof rawToken === 'string' && rawToken.trim())
          sessionToken = rawToken.trim()
        const rawGeom = request.get('geometries')
        if (typeof rawGeom === 'string' && rawGeom.trim()) {
          const g = rawGeom.trim().toLowerCase()
          if (g !== 'points' && g !== 'polyline6' && g !== 'geojson')
            throw invalidParameter('geometries', 'geometries must be "points", "polyline6", or "geojson"')
          geometries = g
        }
      }

      const maxWaypoints = Number(config.mapshq.routing.maxWaypoints || 25)
      const waypoints = parsePointList(rawWaypoints, 'waypoints', 2, maxWaypoints)
      const profile = parseProfile(rawProfile, 'driving')

      if (departAt && Number.isNaN(Date.parse(departAt)))
        throw invalidParameter('departAt', 'departAt must be a valid ISO-8601 date-time string')

      const routes = await routingEngine().directions({
        waypoints,
        profile,
        alternatives,
        language,
        departAt,
      })

      let navSession: { session_token: string, reroute_count: number, billed: boolean } | undefined
      if (sessionToken) {
        if (sessionToken.length < 8 || sessionToken.length > 128)
          throw invalidParameter('session_token', 'session_token must be between 8 and 128 characters')
        const decision = await touchNavigationSession(maps.teamId, sessionToken)
        req._billable = decision.billable
        req._billableMeter = 'navigation'
        navSession = {
          session_token: decision.sessionToken,
          reroute_count: decision.rerouteCount,
          billed: decision.billable === 'session',
        }
      }

      const formattedRoutes = geometries === 'points'
        ? routes
        : routes.map((r) => {
            const pts = r.geometry as LatLngPoint[]
            const geometry = geometries === 'polyline6'
              ? encodePolyline(pts, 6)
              : { type: 'LineString' as const, coordinates: pts.map(p => [p.lng, p.lat] as [number, number]) }
            return { ...r, geometry }
          })

      return new Response(JSON.stringify({
        routes: formattedRoutes,
        profile,
        language,
        ...(geometries !== 'points' ? { geometries } : {}),
        ...(navSession ? { navigation_session: navSession } : {}),
        attribution: config.mapshq.routing.attribution,
      }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
