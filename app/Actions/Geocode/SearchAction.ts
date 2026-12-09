import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { clientAddress, getTraceId } from '@stacksjs/router'
import { schema } from '@stacksjs/validation/runtime'
import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { parseGeoParams } from '../../Search/params'
import { documentedParams } from '../../Search/paramDocs'
import { RESULT_ENVELOPE_SCHEMA } from '../../Search/resultSchema'
import { effectiveTypes } from '../../Search/poiAccess'
import { suggestConfig, suggestDeps } from '../../Search/runtime'
import { debugAllowed } from '../../Search/debug'
import { cacheableQuery, cachedResults, cacheTiming } from '../../Search/ResultCache'
import { serverTiming, suggest } from '../../Search/suggest'
import { parseInclude, withIncludes } from '../../Search/Lookup/include'
import { mergeOverlayResults, searchOverlays } from '../../Search/Overlay/OverlayLookup'
import { filterPermanentResults, storableSources } from '../../Search/permanent'
import { invalidParameter, problemResponse, problemResponses, validationProblem } from '../../Support/ApiError'
import { parseFieldMask, parseResponseFormat, serializeGeocodeEnvelope } from '../../Support/responseFormat'
import { cityPointOf } from '../../Search/Lookup/IpLookup'
import { isEdgeReplay, markEdgeCacheable, replayResponse, replayResultCount } from '../../Edge/origin'

/**
 * `GET /v1/search` (#55): forward geocoding of a finished query, on the
 * Gazetteer contract ts-maps' `GazetteerGeocoder.search` calls, so a ts-maps
 * map points at MapsHQ by changing `baseUrl` alone.
 *
 * The same pipeline as `/v1/suggest`, with the last word matched whole
 * rather than as a prefix. Billed per request, never as a session. A repeat
 * the edge answered (#62) arrives as a replay (app/Edge/origin.ts): it is
 * billed, and answered with 204.
 */
export default new Action({
  name: 'SearchAction',
  description: 'Forward geocoding of a complete address, street or place',
  method: 'GET',

  validations: {
    q: {
      rule: schema.string().max(config.mapshq.suggest.maxLength),
      message: `q must be at most ${config.mapshq.suggest.maxLength} characters.`,
      description: 'The text typed so far. Empty or very short text answers `{ results: [] }` rather than an error.',
      example: '10 rue de rivoli',
    },
    ...documentedParams('proximity', 'lat', 'lng', 'bbox', 'countries', 'language', 'types', 'categories', 'limit', 'include', 'debug', 'format', 'fields'),
  },
  validationResponse: errors => validationProblem(errors, getTraceId()),
  responses: {
    200: { description: 'Results: `{ results, attribution, storage }` with ts-maps `GeocodingResult` items', schema: RESULT_ENVELOPE_SCHEMA },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'unavailable', 'internal_error'),
  },
  responseHeaders: {
    'Server-Timing': { description: 'Duration of each pipeline stage (parse, tier1, tier2, rank, format), and `cache;desc=hit` or `cache;desc=miss` for the result cache (#60); a hit lists no stages' },
    'X-MapsHQ-Release': { description: 'The data release that answered' },
    'X-MapsHQ-Degraded': { description: '`1` when house numbers could not be resolved and results are street level' },
    'X-MapsHQ-Storage': { description: '`permanent` when results may be stored indefinitely (`permanent=true`), else `temporary` (#144)' },
    'X-MapsHQ-Cache': { description: '`edge` when the edge cache answered (#62, ADR 0011), `miss` when it looked and forwarded; absent when the edge did not look (an uncacheable request, or no edge in front). An edge answer carries no `X-HQ-Usage`: it is billed when the edge replays it' },
  },

  async handle(request) {
    try {
      const q = String(request.get('q') ?? '')
      if (q.length > config.mapshq.suggest.maxLength)
        throw invalidParameter('q', `q must be at most ${config.mapshq.suggest.maxLength} characters`)
      // The edge already answered this request: the 2xx bills it, and nothing is searched (#62).
      if (isEdgeReplay(request)) {
        Object.assign(request, { _resultCount: replayResultCount(request) })
        return replayResponse()
      }
      const { params: limits, countries } = config.mapshq
      const params = parseGeoParams(name => request.get(name) as string | null | undefined, {
        covered: countries,
        maxCountries: limits.maxCountries,
        maxLimit: limits.maxLimit,
        defaultLimit: limits.defaultLimit,
        originVerified: false,
        ipCountry: request.headers.get('cf-ipcountry'),
        // `proximity=ip` (#157): the city of the address the request came from.
        callerPoint: () => cityPointOf(clientAddress(request as unknown as Request)),
        poi: config.mapshq.poi.enabled,
      })
      // Points of interest in the default types only for plans that include them (#145).
      const types = effectiveTypes(params.types, (request as { _maps?: Pick<MapsKeyContext, 'entitlements'> })._maps?.entitlements)
      if (types)
        params.types = types
      const format = parseResponseFormat(request.get('format'))
      const fieldMask = parseFieldMask(request.get('fields'))
      const includes = parseInclude(request.get('include'))
      const permanent = Boolean((request as { _permanent?: boolean })._permanent)
      const projectId = (request as { _maps?: { projectId?: number } })._maps?.projectId
      // The ranking breakdown: the playground, or a key with the `debug` scope (app/Search/debug.ts).
      const debug = debugAllowed(request as never)
      // Repeats are answered from the in-process cache (#60); debug answers never are.
      // The cache holds only the shared answer: overlays (#153) and the permanent filter (#144) apply after it.
      const deps = await suggestDeps()
      const [answer, overlayHits] = await Promise.all([
        cachedResults('search', cacheableQuery(q, params), deps.release, query => suggest({ ...query, complete: true, ...(debug ? { debug: true } : {}) }, deps, suggestConfig()), { bypass: debug }),
        searchOverlays(projectId, q, {
          limit: params.limit,
          ...(params.countries ? { countries: params.countries } : {}),
          ...(params.bbox ? { bbox: params.bbox } : {}),
          ...(params.proximity ? { proximity: params.proximity } : {}),
        }),
      ])
      const { outcome } = answer
      let body = outcome.body
      if (permanent) {
        const filtered = filterPermanentResults(body.results, await storableSources(), deps.attribution)
        const permanentOverlays = overlayHits.map(r => ({ ...r, properties: { ...(r.properties ?? {}), permanent: true } }))
        body = {
          results: mergeOverlayResults(filtered.results, permanentOverlays, params.limit),
          attribution: filtered.attribution,
          storage: 'permanent',
        }
      }
      else {
        body = {
          ...body,
          results: mergeOverlayResults(body.results, overlayHits, params.limit),
          storage: 'temporary',
        }
      }
      const headers = new Headers({
        'Content-Type': 'application/json',
        'Server-Timing': [serverTiming(outcome.timings), cacheTiming(answer)].filter(Boolean).join(', '),
        'X-MapsHQ-Storage': permanent ? 'permanent' : 'temporary',
        'Cache-Control': outcome.degraded || debug || permanent || overlayHits.length ? 'no-store' : 'private, max-age=60',
      })
      // The shared answer, the same for every caller the edge lets through, may be kept there (#62).
      const callerBiased = String(request.get('proximity') ?? '').trim().toLowerCase() === 'ip'
      const customShape = format !== 'json' || fieldMask !== null
      markEdgeCacheable(headers, !customShape && !outcome.degraded && !debug && !permanent && !overlayHits.length && !callerBiased, outcome.release)
      if (outcome.release) headers.set('X-MapsHQ-Release', outcome.release)
      if (outcome.degraded) headers.set('X-MapsHQ-Degraded', '1')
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
