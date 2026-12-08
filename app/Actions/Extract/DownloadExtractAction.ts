import { existsSync, readFileSync } from 'node:fs'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import Extract from '../../Models/Extract'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'
import { verifyExtractDownload } from '../../Tiles/extracts'

/**
 * `GET /v1/extracts/{id}/download?exp=<epoch>&sig=<hmac>` (#171):
 * serve a completed regional PMTiles archive via time-limited signed URL.
 */
export default new Action({
  name: 'DownloadExtractAction',
  description: 'Download a ready regional PMTiles extract using a signed expiring URL',
  method: 'GET',

  responses: {
    200: { description: 'Binary PMTiles archive' },
    ...problemResponses('invalid_key', 'not_found', 'conflict', 'internal_error'),
  },

  async handle(request) {
    try {
      const publicId = String(request.getParam('id') ?? '')
      const exp = Number(request.get('exp') ?? '')
      const sig = String(request.get('sig') ?? '')

      if (!publicId || !sig || !verifyExtractDownload(publicId, exp, sig))
        throw new ApiError('invalid_key', 'Extract download URL is invalid or expired')

      const row = await Extract.where('public_id', publicId).first()
      if (!row)
        throw new ApiError('not_found', `Extract ${publicId} not found`)
      if (row.status !== 'ready')
        throw new ApiError('conflict', `Extract ${publicId} is ${row.status}, not ready`)
      if (row.expiresAt && Date.parse(row.expiresAt) < Date.now())
        throw new ApiError('invalid_key', 'Extract download URL has expired')
      if (!row.storagePath || !existsSync(row.storagePath))
        throw new ApiError('not_found', `Extract file for ${publicId} is no longer available`)

      const bytes = new Uint8Array(readFileSync(row.storagePath))
      const filename = row.region ? `mapshq-${row.region.toLowerCase()}-z${row.maxZoom}.pmtiles` : `mapshq-${publicId}.pmtiles`

      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Length': String(bytes.byteLength),
          'Cache-Control': 'private, max-age=3600',
          'X-MapsHQ-Attribution': '© MapsHQ, © OpenStreetMap contributors (ODbL 1.0)',
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
