import type { MapsKeyContext, MapsPublicContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { parseGeoParams } from '../../Search/params'
import { retrieve } from '../../Search/retrieve'
import { suggestConfig, suggestDeps } from '../../Search/runtime'
import { parseSessionToken, retrieveCall } from '../../Search/Session'
import { parseInclude, withIncludes } from '../../Search/Lookup/include'
import { filterPermanentResults, storableSources } from '../../Search/permanent'
import { problemResponse, problemResponses, validationProblem } from '../../Support/ApiError'
import { parseFieldMask, parseResponseFormat, serializeGeocodeEnvelope } from '../../Support/responseFormat'
import { documentedParams } from '../../Search/paramDocs'
import { RESULT_ENVELOPE_SCHEMA } from '../../Search/resultSchema'

/**
 * Resolve the canonical feature id from the request.
 *
 * When a client requests `/v1/retrieve/mhq:address:123:12%20bis` without double-encoding,
 * the HTTP router decodes `%20` into a literal space before `getParam('id')`. Reading the
 * raw path segment preserves canonical percent-encoding while double-encoded requests
 * (`/v1/retrieve/mhq%3Aaddress%3A123%3A12%2520bis`) still use `getParam('id')`.
 */
function rawFeatureId(request: { url?: string, getParam: (name: string) => unknown }): string {
  const param = String(request.getParam('id') ?? '')
  if (typeof request.url === 'string') {
    const pathname = request.url.split('?')[0] ?? ''
    const idx = pathname.indexOf('/v1/retrieve/')
    if (idx !== -1) {
      const segment = pathname.slice(idx + '/v1/retrieve/'.length)
      if (segment.startsWith('mhq:'))
        return segment
    }
  }
  return param
}

/**
 * `GET /v1/retrieve/{id}` (#54): the full result for a suggestion's id, with
 * every property. With a `session_token` it closes the suggest session, so
 * the session of suggests plus this retrieve is billed as one unit.
 */
export default new Action({
  name: 'RetrieveAction',
  description: 'The full result for a suggestion\'s id; ends its suggest session',
  method: 'GET',

  validations: documentedParams('session_token', 'language', 'include', 'format', 'fields'),
  validationResponse: errors => validationProblem(errors, getTraceId()),

  responses: {
    200: { description: 'The feature: `{ results: [GeocodingResult], attribution, storage }`', schema: RESULT_ENVELOPE_SCHEMA },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'not_found', 'gone', 'unavailable', 'internal_error'),
  },
  responseHeaders: {
    'X-MapsHQ-Billable': { description: '`session`, `none` (part of a session already counted, or a free keyless public request) or `request`' },
    'X-MapsHQ-Access': { description: '`public` when answered under the free unauthenticated hourly allowance; absent on keyed requests' },
    'X-MapsHQ-Current-Id': { description: 'The id the feature has now, when the requested id is from an older release and the feature merged into another (#58)' },
    'X-MapsHQ-Storage': { description: '`permanent` when results may be stored indefinitely (`permanent=true`), else `temporary` (#144)' },
  },

  async handle(request) {
    try {
      const token = parseSessionToken(request.get('session_token'))
      const format = parseResponseFormat(request.get('format'))
      const fieldMask = parseFieldMask(request.get('fields'))
      const { params: limits, countries } = config.mapshq
      const geo = parseGeoParams(name => (name === 'language' ? request.get(name) as string | null | undefined : undefined), {
        covered: countries,
        maxCountries: limits.maxCountries,
        maxLimit: limits.maxLimit,
        defaultLimit: limits.defaultLimit,
      })
      const includes = parseInclude(request.get('include'))
      const permanent = Boolean((request as { _permanent?: boolean })._permanent)
      const deps = await suggestDeps()
      const outcome = await retrieve(rawFeatureId(request), deps, {
        maxInterpolationGapMeters: suggestConfig().maxInterpolationGapMeters,
        ...(geo.language ? { language: geo.language } : {}),
      })
      const maps = (request as { _maps?: Pick<MapsKeyContext, 'teamId'> })._maps
      const isPublic = !maps && Boolean((request as { _mapsPublic?: MapsPublicContext })._mapsPublic)
      const teamId = maps?.teamId
      const billing = isPublic
        ? { unit: 'none' as const }
        : permanent
          ? { unit: 'request' as const }
          : await retrieveCall(token, teamId)
      Object.assign(request, { _billable: billing.unit })
      let body = outcome.body
      if (permanent) {
        const filtered = filterPermanentResults(body.results, await storableSources(), deps.attribution)
        body = { results: filtered.results, attribution: filtered.attribution, storage: 'permanent' }
      }
      else {
        body = { ...body, storage: 'temporary' }
      }
      const headers = new Headers({
        'Content-Type': 'application/json',
        'X-MapsHQ-Billable': billing.unit,
        'X-MapsHQ-Storage': permanent ? 'permanent' : 'temporary',
        'Cache-Control': outcome.degraded || permanent ? 'no-store' : 'private, max-age=300',
      })
      if (isPublic)
        headers.set('X-MapsHQ-Access', 'public')
      if (outcome.release) headers.set('X-MapsHQ-Release', outcome.release)
      if (outcome.degraded) headers.set('X-MapsHQ-Degraded', '1')
      if (outcome.currentId) headers.set('X-MapsHQ-Current-Id', outcome.currentId)
      // For the request log (#102, app/Support/requestLog.ts).
      Object.assign(request, { _resultCount: body.results.length })
      const finalBody = includes.size ? { ...body, results: withIncludes(body.results, includes) } : body
      return new Response(serializeGeocodeEnvelope(finalBody, headers, format, fieldMask), { status: 200, headers })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
