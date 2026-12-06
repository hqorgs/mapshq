import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { cancelBatchJob } from '../../Search/batch'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `DELETE /v1/batch/{id}` (ADR 0004): cancel an active batch job and remove its files.
 */
export default new Action({
  name: 'BatchCancelAction',
  description: 'Cancel and delete a batch geocoding job',
  method: 'DELETE',

  responses: {
    204: { description: 'Batch job cancelled and deleted' },
    ...problemResponses('not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')
      const id = String(request.getParam('id') ?? '')
      await cancelBatchJob(id, maps.teamId)
      return new Response(null, { status: 204 })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
