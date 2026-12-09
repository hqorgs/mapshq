import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { randomBytes } from 'node:crypto'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { buildExportById } from '../../Jobs/BuildExportJob'
import Export, { EXPORT_FORMATS, EXPORT_TYPES } from '../../Models/Export'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { commitIdempotentResponse } from '../../Support/idempotency'
import { exportDownloadUrl } from '../../Support/Exports/signing'

function presentExport(row: Record<string, unknown>) {
  const pubId = String(row.publicId)
  const expiresAt = row.expiresAt ? String(row.expiresAt) : null
  const downloadUrl = row.status === 'ready' && expiresAt
    ? exportDownloadUrl(pubId, expiresAt)
    : null
  return {
    id: pubId,
    type: row.type,
    format: row.format,
    status: row.status,
    row_count: Number(row.rowCount ?? 0),
    byte_size: Number(row.byteSize ?? 0),
    expires_at: expiresAt,
    download_url: downloadUrl,
    error: row.errorMessage ?? null,
  }
}

/**
 * `POST /v1/exports` and `GET /v1/exports/{id}` (#185):
 * generate and inspect project-scoped usage, invoice, and batch-result exports.
 */
export default new Action({
  name: 'ExportsAction',
  description: 'Request or check the status of a customer usage, invoice or batch data export',
  method: 'POST',

  responses: {
    200: { description: 'Export status and signed download URL' },
    201: { description: 'Export created and generated' },
    ...problemResponses('invalid_parameter', 'not_found', 'unprocessable', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      const id = String(request.getParam?.('id') ?? '').trim()
      const method = request.method.toUpperCase()

      if (method === 'GET' && id) {
        const row = await Export.where('public_id', id).first()
        if (!row || Number((row as { project_id?: number }).project_id) !== maps.projectId)
          throw new ApiError('not_found', `Export ${id} not found`)
        return new Response(JSON.stringify(presentExport(row as unknown as Record<string, unknown>)), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      if (method === 'POST') {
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

        const type = String(body.type ?? '').trim()
        if (!(EXPORT_TYPES as readonly string[]).includes(type))
          throw invalidParameter('type', `type must be one of: ${EXPORT_TYPES.join(', ')}`)

        const format = String(body.format ?? 'csv').trim().toLowerCase()
        if (!(EXPORT_FORMATS as readonly string[]).includes(format))
          throw invalidParameter('format', `format must be one of: ${EXPORT_FORMATS.join(', ')}`)

        const parameters = body.parameters && typeof body.parameters === 'object' && !Array.isArray(body.parameters)
          ? body.parameters as Record<string, unknown>
          : {}
        if (typeof body.month === 'string') parameters.month = body.month
        if (typeof body.from === 'string') parameters.from = body.from
        if (typeof body.to === 'string') parameters.to = body.to
        if (typeof body.batch_id === 'string') parameters.batch_id = body.batch_id

        const publicId = `exp_${randomBytes(10).toString('hex')}`
        const created = await Export.create({
          publicId,
          teamId: maps.teamId,
          project_id: maps.projectId,
          type: type as typeof EXPORT_TYPES[number],
          format: format as typeof EXPORT_FORMATS[number],
          parameters: JSON.stringify(parameters),
          status: 'queued',
        })

        await buildExportById({ exportId: Number(created.id) })
        const ready = await Export.where('id', created.id).first()
        return await commitIdempotentResponse(request, new Response(JSON.stringify(presentExport(ready as unknown as Record<string, unknown>)), {
          status: 201,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        }))
      }

      throw new ApiError('invalid_parameter', `Unsupported method ${method}`)
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
