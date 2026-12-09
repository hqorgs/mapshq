import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { bulkImportOverlays, parseOverlayCsv, validateOverlayInput } from '../../Search/Overlay/OverlayLookup'
import { resolveOverlayScope } from '../../Search/Overlay/scope'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'
import { commitIdempotentResponse } from '../../Support/idempotency'

/** `POST /v1/overlays/import` and `POST /api/overlays/import` (#153): bulk import from CSV or JSON. */
export default new Action({
  name: 'ImportOverlaysAction',
  description: 'Bulk import private overlay places from CSV or JSON',
  method: 'POST',

  responses: {
    200: { description: 'Import summary: `{ imported, updated, total }`' },
    ...problemResponses('invalid_parameter', 'unprocessable', 'scope_not_allowed', 'quota_exceeded', 'internal_error'),
  },

  async handle(request) {
    try {
      const scope = await resolveOverlayScope(request)
      const contentType = (request.headers.get('content-type') ?? '').toLowerCase()
      let items
      if (contentType.includes('text/csv') || contentType.includes('text/plain')) {
        const reqAny = request as unknown as { _rawBody?: string, text?: () => Promise<string>, raw?: Request, body?: unknown }
        const text = typeof reqAny._rawBody === 'string'
          ? reqAny._rawBody
          : typeof reqAny.text === 'function'
            ? await reqAny.text()
            : reqAny.raw && typeof reqAny.raw.text === 'function'
              ? await reqAny.raw.text()
              : typeof reqAny.body === 'string'
                ? reqAny.body
                : ''
        items = parseOverlayCsv(text)
      }
      else {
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
        if (typeof body.csv === 'string') {
          items = parseOverlayCsv(body.csv)
        }
        else if (Array.isArray(body.places)) {
          items = body.places.map((row) => {
            if (!row || typeof row !== 'object' || Array.isArray(row))
              throw new ApiError('unprocessable', 'Each entry in places must be an object')
            return validateOverlayInput(row as Record<string, unknown>)
          })
        }
        else {
          throw new ApiError('unprocessable', 'Body must include a places array or csv string')
        }
      }

      const summary = await bulkImportOverlays(scope, items)
      return await commitIdempotentResponse(request, new Response(JSON.stringify(summary), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      }))
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
