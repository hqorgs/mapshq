import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { createOverlay, validateOverlayInput } from '../../Search/Overlay/OverlayLookup'
import { resolveOverlayScope } from '../../Search/Overlay/scope'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'
import { commitIdempotentResponse } from '../../Support/idempotency'

/** `POST /v1/overlays` and `POST /api/overlays` (#153): create one private overlay place. */
export default new Action({
  name: 'CreateOverlayAction',
  description: 'Create a private overlay place in the current project',
  method: 'POST',

  responses: {
    201: { description: 'Created overlay place: `{ place }`' },
    ...problemResponses('invalid_parameter', 'scope_not_allowed', 'conflict', 'quota_exceeded', 'internal_error'),
  },

  async handle(request) {
    try {
      const scope = await resolveOverlayScope(request)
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
      const input = validateOverlayInput(body)
      const place = await createOverlay(scope, input)
      return await commitIdempotentResponse(request, new Response(JSON.stringify({ place }), {
        status: 201,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      }))
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
