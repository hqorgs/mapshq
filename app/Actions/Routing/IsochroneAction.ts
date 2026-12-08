import type { Admission } from '@stacksjs/hq/meter'
import type { IsochronePolygon } from 'ts-maps/services'
import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { nextPeriodStart } from '@stacksjs/hq/meter'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { routingEngine } from '../../Support/Routing/engine'
import { parsePoint, parseProfile } from '../../Support/Routing/params'

interface IsochroneRequest {
  _maps?: MapsKeyContext
  _billableQuantity?: number
  _admitQuantity?: (quantity: number) => Promise<Admission>
}

interface CachedIsochrone {
  expiresAt: number
  polygons: IsochronePolygon[]
}

const isochroneCache = new Map<string, CachedIsochrone>()

export function resetIsochroneCache(): void {
  isochroneCache.clear()
}

function toGeoJsonRing(ring: IsochronePolygon['geometry']): number[][] {
  const coords = ring.map((pt) => {
    const p = pt as { lat: number, lng: number }
    return [p.lng, p.lat]
  })
  if (coords.length > 0) {
    const first = coords[0]!
    const last = coords[coords.length - 1]!
    if (first[0] !== last[0] || first[1] !== last[1])
      coords.push([first[0]!, first[1]!])
  }
  return coords
}

/**
 * `GET /v1/isochrone` (#175): reachable area polygons by travel time (minutes)
 * or distance (meters), returned as GeoJSON FeatureCollection plus `ts-maps`
 * `IsochronePolygon[]`, cached by rounded center/profile/contours, metered per contour.
 */
export default new Action({
  name: 'IsochroneAction',
  description: 'Compute reachable time or distance isochrone polygons from a center point',
  method: 'GET',

  responses: {
    200: { description: 'GeoJSON FeatureCollection + ts-maps IsochronePolygon[]' },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'quota_exceeded', 'unavailable', 'internal_error'),
  },

  async handle(request) {
    try {
      const req = request as unknown as IsochroneRequest
      const maps = req._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      const center = parsePoint(request.get('center'), 'center')
      const profile = parseProfile(request.get('profile'), 'driving')
      const rawMetric = String(request.get('contourMetric') ?? request.get('contour_metric') ?? 'time').trim().toLowerCase()
      if (rawMetric !== 'time' && rawMetric !== 'distance')
        throw invalidParameter('contourMetric', 'contourMetric must be "time" or "distance"')

      const rawContours = String(request.get('contours') ?? '').trim()
      if (!rawContours)
        throw invalidParameter('contours', 'contours must be a comma-separated list of positive numbers')
      const contours = rawContours.split(',').map(s => Number(s.trim())).filter(n => Number.isFinite(n) && n > 0)
      const maxContours = Number(config.mapshq.routing.maxContours || 4)
      if (contours.length === 0 || contours.length > maxContours)
        throw invalidParameter('contours', `contours must contain between 1 and ${maxContours} positive numbers`)
      contours.sort((a, b) => a - b)

      const maxVal = rawMetric === 'time' ? maps.entitlements.isochroneMaxMinutes : maps.entitlements.isochroneMaxMeters
      const highest = contours[contours.length - 1]!
      if (highest > maxVal) {
        const unit = rawMetric === 'time' ? 'minutes' : 'meters'
        throw new ApiError(
          'plan_not_entitled',
          `Contour ${highest} ${unit} exceeds the ${maps.entitlements.plan} plan limit of ${maxVal} ${unit}`,
          { param: 'contours', upgradeUrl: upgradeUrl() },
        )
      }

      let denoise: number | undefined
      const rawDenoise = request.get('denoise')
      if (rawDenoise !== undefined && rawDenoise !== null && rawDenoise !== '') {
        denoise = Number(rawDenoise)
        if (!Number.isFinite(denoise) || denoise < 0 || denoise > 1)
          throw invalidParameter('denoise', 'denoise must be between 0 and 1')
      }

      let generalize: number | undefined
      const rawGen = request.get('generalize')
      if (rawGen !== undefined && rawGen !== null && rawGen !== '') {
        generalize = Number(rawGen)
        if (!Number.isFinite(generalize) || generalize < 0)
          throw invalidParameter('generalize', 'generalize must be a non-negative number of meters')
      }

      const admission = req._admitQuantity ? await req._admitQuantity(contours.length) : null
      if (admission && !admission.accept) {
        const resetAt = nextPeriodStart('month', new Date())!
        throw new ApiError('quota_exceeded', `Insufficient quota for ${contours.length} isochrone contours`, {
          upgradeUrl: upgradeUrl(),
          resetAt,
          retryAfter: Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000)),
        })
      }

      const cacheKey = `${center.lat.toFixed(4)},${center.lng.toFixed(4)}|${profile}|${rawMetric}|${contours.join(',')}|${denoise ?? ''}|${generalize ?? ''}`
      const now = Date.now()
      const cached = isochroneCache.get(cacheKey)
      let polygons: IsochronePolygon[]
      let cacheHit = false

      if (cached && cached.expiresAt > now) {
        polygons = cached.polygons
        cacheHit = true
      }
      else {
        polygons = await routingEngine().isochrone({
          center,
          profile,
          contours,
          contourMetric: rawMetric,
          denoise,
          generalize,
        })
        const ttlMs = Math.max(1, Number(config.mapshq.routing.isochroneCacheSeconds || 300)) * 1000
        if (isochroneCache.size > 500) isochroneCache.clear()
        isochroneCache.set(cacheKey, { polygons, expiresAt: now + ttlMs })
      }

      const features = polygons.map(poly => ({
        type: 'Feature' as const,
        properties: {
          contour: poly.contour,
          metric: rawMetric,
          profile,
        },
        geometry: {
          type: 'Polygon' as const,
          coordinates: [
            toGeoJsonRing(poly.geometry),
            ...(poly.holes ?? []).map(hole => toGeoJsonRing(hole)),
          ],
        },
      }))

      req._billableQuantity = contours.length
      return new Response(JSON.stringify({
        type: 'FeatureCollection',
        features,
        isochrones: polygons,
        attribution: config.mapshq.routing.attribution,
      }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'private, max-age=300',
          'X-MapsHQ-Cache': cacheHit ? 'HIT' : 'MISS',
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
