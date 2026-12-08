import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { buildElevationProfile, getElevations } from '../../Support/Routing/elevation'
import { decodePolyline } from '../../Support/Routing/engine'
import { parsePointList } from '../../Support/Routing/params'

/**
 * `POST /v1/elevation` (#178, ADR 0007): point heights and evenly resampled
 * route elevation profiles from Copernicus DEM GLO-30 (surface model).
 * Matches `ts-maps` `ElevationProvider` (`elevations: Array<number | null>`).
 */
export default new Action({
  name: 'ElevationAction',
  description: 'Query point surface elevations or resample an elevation profile along a line',
  method: 'POST',

  responses: {
    200: { description: 'Point elevations (number | null) or resampled elevation profile' },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'unprocessable', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      let body: Record<string, unknown>
      if (request.method === 'GET') {
        body = {}
        const rawPoints = request.get('points')
        if (typeof rawPoints === 'string' && rawPoints.trim())
          body.points = rawPoints.trim()
        const rawLine = request.get('line') ?? request.get('polyline')
        if (typeof rawLine === 'string' && rawLine.trim())
          body.line = rawLine.trim()
        const rawSamples = request.get('samples')
        if (rawSamples !== undefined && rawSamples !== null && String(rawSamples).trim() !== '')
          body.samples = Number(rawSamples)
        const rawPrecision = request.get('precision')
        if (rawPrecision === '5') body.precision = 5
      }
      else {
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
      }

      const maxPoints = maps.entitlements.elevationPointsPerRequest
      const attribution = config.mapshq.terrain.attribution

      // Profile mode: `line` (encoded polyline or coordinate array) + `samples`
      if (body.line !== undefined || body.polyline !== undefined) {
        const rawLine = body.line ?? body.polyline
        const precision = body.precision === 5 ? 5 : 6
        const line = typeof rawLine === 'string'
          ? decodePolyline(rawLine, precision)
          : parsePointList(rawLine, 'line', 2, maxPoints)

        if (line.length < 2)
          throw invalidParameter('line', 'line must contain at least 2 points')

        const samples = body.samples !== undefined ? Number(body.samples) : Math.min(50, maxPoints)
        if (!Number.isInteger(samples) || samples < 2)
          throw invalidParameter('samples', 'samples must be an integer >= 2')
        if (samples > maxPoints) {
          throw new ApiError(
            'plan_not_entitled',
            `Requested ${samples} profile samples exceeds the ${maps.entitlements.plan} plan limit of ${maxPoints}`,
            { param: 'samples', upgradeUrl: upgradeUrl() },
          )
        }

        const profile = await buildElevationProfile(line, samples)
        return new Response(JSON.stringify({
          mode: 'profile',
          model: 'dsm',
          source: 'Copernicus DEM GLO-30 (~30m horizontal, <4m vertical LE90)',
          ...profile,
          elevations: profile.points.map(p => p.elevation),
          attribution,
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=3600' },
        })
      }

      // Point list mode: `points` (array in POST, or semicolon-separated `lat,lng;lat,lng` in GET)
      const isStringPoints = typeof body.points === 'string' && body.points.trim().length > 0
      if (!isStringPoints && (!Array.isArray(body.points) || body.points.length === 0))
        throw invalidParameter('points', 'Provide points[] or line + samples')
      const pointCount = isStringPoints
        ? (body.points as string).split(';').filter(s => s.trim().length > 0).length
        : (body.points as unknown[]).length
      if (pointCount > maxPoints) {
        throw new ApiError(
          'plan_not_entitled',
          `Requested ${pointCount} elevation points exceeds the ${maps.entitlements.plan} plan limit of ${maxPoints}`,
          { param: 'points', upgradeUrl: upgradeUrl() },
        )
      }

      const points = parsePointList(body.points, 'points', 1, maxPoints)
      const elevations = await getElevations(points)

      return new Response(JSON.stringify({
        mode: 'points',
        model: 'dsm',
        source: 'Copernicus DEM GLO-30 (~30m horizontal, <4m vertical LE90)',
        elevations,
        results: points.map((pt, i) => ({ lat: pt.lat, lng: pt.lng, elevation: elevations[i] ?? null })),
        attribution,
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=3600' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
