import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import Boundary from '../../Models/Boundary'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/boundaries/{id}` and `GET /v1/boundaries/{id}/geojson` (#184):
 * paid Boundaries product metadata lookup and full GeoJSON geometry download
 * with stable feature IDs for choropleth data joins.
 */
export default new Action({
  name: 'ShowBoundaryAction',
  description: 'Fetch boundary metadata or full GeoJSON geometry for choropleth joins',
  method: 'GET',

  responses: {
    200: { description: 'Boundary metadata or GeoJSON Feature' },
    ...problemResponses('plan_not_entitled', 'not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      if (!maps.entitlements.boundariesProduct) {
        throw new ApiError(
          'plan_not_entitled',
          `The ${maps.entitlements.plan} plan does not include the Boundaries product; upgrade to Pro or Business for boundary downloads and tilesets`,
          { upgradeUrl: upgradeUrl() },
        )
      }

      const id = String(request.getParam?.('id') ?? '').trim()
      const row = await Boundary.where('boundary_id', id).first()
      if (!row)
        throw new ApiError('not_found', `Boundary "${id}" not found`)

      const wantsGeoJson = new URL(request.url).pathname.endsWith('/geojson')
      if (wantsGeoJson) {
        return new Response(JSON.stringify({
          type: 'Feature',
          id: row.boundaryId,
          bbox: [Number(row.minLng), Number(row.minLat), Number(row.maxLng), Number(row.maxLat)],
          properties: {
            id: row.boundaryId,
            level: row.level,
            name: row.name,
            iso_code: row.isoCode ?? null,
            parent_id: row.parentId ?? null,
            country: row.country,
            source: row.sourceSlug,
            license: row.licenseName,
          },
          geometry: JSON.parse(row.geometry),
        }), {
          status: 200,
          headers: {
            'Content-Type': 'application/geo+json',
            'Cache-Control': 'private, max-age=86400',
          },
        })
      }

      return new Response(JSON.stringify({
        id: row.boundaryId,
        level: row.level,
        name: row.name,
        iso_code: row.isoCode ?? null,
        parent_id: row.parentId ?? null,
        country: row.country,
        source: row.sourceSlug,
        license: row.licenseName,
        bbox: [Number(row.minLng), Number(row.minLat), Number(row.maxLng), Number(row.maxLat)],
        geojson_url: `/v1/boundaries/${encodeURIComponent(row.boundaryId)}/geojson`,
      }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'private, max-age=3600',
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
