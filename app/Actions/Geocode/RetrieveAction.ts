import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { retrieve } from '../../Search/retrieve'
import { suggestConfig, suggestDeps } from '../../Search/runtime'
import { parseSessionToken, retrieveCall } from '../../Search/Session'
import { problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/retrieve/{id}` (#54): the full result for a suggestion's id, with
 * every property. With a `session_token` it closes the suggest session, so
 * the session of suggests plus this retrieve is billed as one unit.
 */
export default new Action({
  name: 'RetrieveAction',
  description: 'The full result for a suggestion\'s id; ends its suggest session',
  method: 'GET',

  responses: {
    200: { description: 'The feature: `{ results: [GeocodingResult], attribution }`' },
    ...problemResponses('invalid_parameter', 'not_found', 'gone', 'unavailable', 'internal_error'),
  },
  responseHeaders: {
    'X-MapsHQ-Billable': { description: '`session`, `none` (part of a session already counted) or `request`' },
    'X-MapsHQ-Current-Id': { description: 'The id the feature has now, when the requested id is from an older release and the feature merged into another (#58)' },
  },

  async handle(request) {
    try {
      const token = parseSessionToken(request.get('session_token'))
      const outcome = await retrieve(String(request.getParam('id')), await suggestDeps(), { maxInterpolationGapMeters: suggestConfig().maxInterpolationGapMeters })
      const billing = await retrieveCall(token)
      Object.assign(request, { _billable: billing.unit })
      const headers = new Headers({ 'Content-Type': 'application/json', 'X-MapsHQ-Billable': billing.unit })
      if (outcome.release) headers.set('X-MapsHQ-Release', outcome.release)
      if (outcome.degraded) headers.set('X-MapsHQ-Degraded', '1')
      if (outcome.currentId) headers.set('X-MapsHQ-Current-Id', outcome.currentId)
      return new Response(JSON.stringify(outcome.body), { status: 200, headers })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
