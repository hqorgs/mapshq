import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { schema } from '@stacksjs/validation/runtime'
import { parseGeoParams } from '../../Search/params'
import { suggestConfig, suggestDeps } from '../../Search/runtime'
import { debugAllowed } from '../../Search/debug'
import { serverTiming, suggest } from '../../Search/suggest'
import { includesTimezone, withTimezones } from '../../Search/Lookup/TimezoneLookup'
import { invalidParameter, problemResponse, problemResponses, validationProblem } from '../../Support/ApiError'

/**
 * `GET /v1/search` (#55): forward geocoding of a finished query, on the
 * Gazetteer contract ts-maps' `GazetteerGeocoder.search` calls, so a ts-maps
 * map points at MapsHQ by changing `baseUrl` alone.
 *
 * The same pipeline as `/v1/suggest`, with the last word matched whole
 * rather than as a prefix. Billed per request, never as a session.
 */
export default new Action({
  name: 'SearchAction',
  description: 'Forward geocoding of a complete address, street or place',
  method: 'GET',

  validations: {
    q: {
      rule: schema.string().max(config.mapshq.suggest.maxLength),
      message: `q must be at most ${config.mapshq.suggest.maxLength} characters.`,
    },
  },
  validationResponse: errors => validationProblem(errors, getTraceId()),
  responses: {
    200: { description: 'Results: `{ results, attribution }` with ts-maps `GeocodingResult` items' },
    ...problemResponses('invalid_parameter', 'unavailable', 'internal_error'),
  },
  responseHeaders: {
    'Server-Timing': { description: 'Duration of each pipeline stage: parse, tier1, tier2, rank, format' },
    'X-MapsHQ-Release': { description: 'The data release that answered' },
    'X-MapsHQ-Degraded': { description: '`1` when house numbers could not be resolved and results are street level' },
  },

  async handle(request) {
    try {
      const q = String(request.get('q') ?? '')
      if (q.length > config.mapshq.suggest.maxLength)
        throw invalidParameter('q', `q must be at most ${config.mapshq.suggest.maxLength} characters`)
      const { params: limits, countries } = config.mapshq
      const params = parseGeoParams(name => request.get(name) as string | null | undefined, {
        covered: countries,
        maxCountries: limits.maxCountries,
        maxLimit: limits.maxLimit,
        defaultLimit: limits.defaultLimit,
        originVerified: false,
        ipCountry: request.headers.get('cf-ipcountry'),
      })
      const timezone = includesTimezone(request.get('include'))
      // The ranking breakdown: the playground, or a key with the `debug` scope (app/Search/debug.ts).
      const debug = debugAllowed(request as never)
      const outcome = await suggest({ q, params, complete: true, ...(debug ? { debug: true } : {}) }, await suggestDeps(), suggestConfig())
      const headers = new Headers({
        'Content-Type': 'application/json',
        'Server-Timing': serverTiming(outcome.timings),
        'Cache-Control': outcome.degraded || debug ? 'no-store' : 'private, max-age=60',
      })
      if (outcome.release) headers.set('X-MapsHQ-Release', outcome.release)
      if (outcome.degraded) headers.set('X-MapsHQ-Degraded', '1')
      // For the request log (#102, app/Support/requestLog.ts).
      Object.assign(request, { _resultCount: outcome.body.results.length })
      return new Response(JSON.stringify(timezone ? { ...outcome.body, results: withTimezones(outcome.body.results) } : outcome.body), { status: 200, headers })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
