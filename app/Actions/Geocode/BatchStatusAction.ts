import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { getBatchJob, presentBatchJob } from '../../Search/batch'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/batch/{id}` (ADR 0004): status and progress of a batch geocoding job.
 */
export default new Action({
  name: 'BatchStatusAction',
  description: 'Get the status and progress of a batch geocoding job',
  method: 'GET',

  responses: {
    200: { description: 'Batch job status: `{ id, mode, status, rows, processed, result_url }`' },
    ...problemResponses('not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')
      const id = String(request.getParam('id') ?? '')
      const job = await getBatchJob(id, maps.teamId)
      return new Response(JSON.stringify(presentBatchJob(job)), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
