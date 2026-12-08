import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { updateOverlay } from '../../Search/Overlay/OverlayLookup'
import { resolveOverlayScope } from '../../Search/Overlay/scope'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/** `PATCH /v1/overlays/{id}` and `PATCH /api/overlays/{id}` (#153): update one private overlay place. */
export default new Action({
  name: 'UpdateOverlayAction',
  description: 'Update a private overlay place in the current project',
  method: 'PATCH',

  responses: {
    200: { description: 'Updated overlay place: `{ place }`' },
    ...problemResponses('invalid_parameter', 'scope_not_allowed', 'not_found', 'conflict', 'internal_error'),
  },

  async handle(request) {
    try {
      const scope = await resolveOverlayScope(request)
      const id = String(request.getParam('id') ?? '').trim()
      if (!id)
        throw new ApiError('not_found', 'Overlay place not found')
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
      const place = await updateOverlay(scope.projectId, id, body)
      return new Response(JSON.stringify({ place }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
