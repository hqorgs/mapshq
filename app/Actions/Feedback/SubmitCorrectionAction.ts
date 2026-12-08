import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { submitCorrection, validateCorrectionSubmission } from '../../Data/Corrections'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `POST /v1/feedback` (#152): report a wrong position, wrong address details,
 * missing address, or an entry that should not exist.
 */
export default new Action({
  name: 'SubmitCorrectionAction',
  description: 'Report an address correction for moderation and inclusion in the next build',
  method: 'POST',

  responses: {
    201: { description: 'Correction submitted: `{ correction, contribution_licence }`' },
    ...problemResponses('invalid_parameter', 'unprocessable', 'rate_limited', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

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

      const input = validateCorrectionSubmission(body)
      const correction = await submitCorrection(
        { teamId: maps.teamId, projectId: maps.projectId, apiKeyId: maps.key.id },
        input,
      )
      return new Response(
        JSON.stringify({
          correction,
          contribution_licence: 'Submitted corrections are licensed to MapsHQ under the Terms of Service (https://mapshq.org/legal/terms#ip) for inclusion in data served to all customers.',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } },
      )
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
