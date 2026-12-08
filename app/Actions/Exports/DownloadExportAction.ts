import { existsSync, readFileSync } from 'node:fs'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import Export from '../../Models/Export'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'
import { verifyExportDownload } from '../../Support/Exports/signing'

/**
 * `GET /v1/exports/{id}/download?exp=<epoch>&sig=<hmac>` (#185):
 * download a ready export file using its time-limited signed URL.
 */
export default new Action({
  name: 'DownloadExportAction',
  description: 'Download a ready data export using a signed expiring URL',
  method: 'GET',

  responses: {
    200: { description: 'CSV or JSON export file' },
    ...problemResponses('invalid_key', 'not_found', 'conflict', 'internal_error'),
  },

  async handle(request) {
    try {
      const publicId = String(request.getParam?.('id') ?? '')
      const exp = Number(request.get('exp') ?? '')
      const sig = String(request.get('sig') ?? '')

      if (!publicId || !sig || !verifyExportDownload(publicId, exp, sig))
        throw new ApiError('invalid_key', 'Export download URL is invalid or expired')

      const row = await Export.where('public_id', publicId).first()
      if (!row)
        throw new ApiError('not_found', `Export ${publicId} not found`)
      if (row.status !== 'ready')
        throw new ApiError('conflict', `Export ${publicId} is ${row.status}, not ready`)
      if (row.expiresAt && Date.parse(row.expiresAt) < Date.now())
        throw new ApiError('invalid_key', 'Export download URL has expired')
      if (!row.storagePath || !existsSync(row.storagePath))
        throw new ApiError('not_found', `Export file for ${publicId} is no longer available`)

      const bytes = new Uint8Array(readFileSync(row.storagePath))
      const ext = row.format === 'json' ? 'json' : 'csv'
      const contentType = row.format === 'json' ? 'application/json' : 'text/csv; charset=utf-8'
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Disposition': `attachment; filename="mapshq-${row.type}-${publicId}.${ext}"`,
          'Content-Length': String(bytes.byteLength),
          'Cache-Control': 'private, no-store',
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
