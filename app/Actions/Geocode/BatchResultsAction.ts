import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { existsSync } from 'node:fs'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { getBatchJob } from '../../Search/batch'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/batch/{id}/results` (ADR 0004): stream the NDJSON result file of a
 * completed batch geocoding job, one line per input row.
 */
export default new Action({
  name: 'BatchResultsAction',
  description: 'Download the NDJSON results of a completed batch geocoding job',
  method: 'GET',

  responses: {
    200: { description: 'NDJSON stream of geocoded batch rows' },
    ...problemResponses('not_found', 'conflict', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')
      const id = String(request.getParam('id') ?? '')
      const job = await getBatchJob(id, maps.teamId)
      if (job.status !== 'completed')
        throw new ApiError('conflict', `Batch job ${id} is ${job.status}, not completed`)
      if (!job.result_path || !existsSync(job.result_path))
        throw new ApiError('not_found', `Result file for batch job ${id} is no longer available`)
      const file = Bun.file(job.result_path)
      return new Response(file.stream(), {
        status: 200,
        headers: {
          'Content-Type': 'application/x-ndjson',
          'Cache-Control': 'private, max-age=3600',
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
