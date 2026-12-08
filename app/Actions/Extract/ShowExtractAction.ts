import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import Extract from '../../Models/Extract'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'
import { extractDownloadUrl } from '../../Tiles/extracts'

/**
 * `GET /v1/extracts/{id}` (#171): inspect status, size estimate, and expiring
 * signed download link for a team-owned PMTiles extract.
 */
export default new Action({
  name: 'ShowExtractAction',
  description: 'Fetch the status and signed download URL of a regional PMTiles extract',
  method: 'GET',

  responses: {
    200: { description: 'Extract metadata and expiring download URL when ready' },
    ...problemResponses('not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      const publicId = String(request.getParam('id') ?? '')
      const row = await Extract.where('public_id', publicId).first()
      if (!row || Number(row.teamId) !== maps.teamId)
        throw new ApiError('not_found', `Extract ${publicId} not found`)

      const downloadUrl = row.status === 'ready' && row.expiresAt
        ? extractDownloadUrl(row.publicId, row.expiresAt)
        : null

      return new Response(JSON.stringify({
        id: row.publicId,
        status: row.status,
        region: row.region ?? null,
        bbox: JSON.parse(row.bbox),
        minzoom: Number(row.minZoom),
        maxzoom: Number(row.maxZoom),
        tile_count: Number(row.tileCount),
        estimated_bytes: Number(row.estimatedBytes),
        bytes: row.status === 'ready' ? Number(row.actualBytes) : null,
        planet_date: row.planetDate ?? null,
        prebuilt: Boolean(row.prebuilt),
        expires_at: row.expiresAt ?? null,
        download_url: downloadUrl,
        error: row.errorMessage ?? null,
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
