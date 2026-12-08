import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { deleteOverlay } from '../../Search/Overlay/OverlayLookup'
import { resolveOverlayScope } from '../../Search/Overlay/scope'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/** `DELETE /v1/overlays/{id}` and `DELETE /api/overlays/{id}` (#153): remove one private overlay place immediately. */
export default new Action({
  name: 'DeleteOverlayAction',
  description: 'Delete a private overlay place from the current project',
  method: 'DELETE',

  responses: {
    204: { description: 'Deleted' },
    ...problemResponses('scope_not_allowed', 'not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const scope = await resolveOverlayScope(request)
      const id = String(request.getParam('id') ?? '').trim()
      if (!id)
        throw new ApiError('not_found', 'Overlay place not found')
      await deleteOverlay(scope.projectId, id)
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
