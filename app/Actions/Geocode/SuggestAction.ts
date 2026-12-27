import type { MapsKeyContext, MapsPublicContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { clientAddress, getTraceId } from '@stacksjs/router'
import { schema } from '@stacksjs/validation/runtime'
import { parseGeoParams } from '../../Search/params'
import { documentedParams } from '../../Search/paramDocs'
import { RESULT_ENVELOPE_SCHEMA } from '../../Search/resultSchema'
import { effectiveTypes } from '../../Search/poiAccess'
import { suggestConfig, suggestDeps } from '../../Search/runtime'
import { parseSessionToken, suggestCall } from '../../Search/Session'
import { debugAllowed, engineDebugAllowed } from '../../Search/debug'
import { mergeOverlayResults, searchOverlays } from '../../Search/Overlay/OverlayLookup'
import { cacheableQuery, cachedResults, cacheTiming } from '../../Search/ResultCache'
import { serverTiming, suggest } from '../../Search/suggest'
import { invalidParameter, problemResponse, problemResponses, validationProblem } from '../../Support/ApiError'
import { parseFieldMask, parseResponseFormat, serializeGeocodeEnvelope } from '../../Support/responseFormat'
import { cityPointOf, countryOf } from '../../Search/Lookup/IpLookup'
import { isEdgeReplay, markEdgeCacheable, replayResponse, replayResultCount } from '../../Edge/origin'
import { noteDemoQuery } from '../../Analytics/demo-query'

/**
 * `GET /v1/suggest` (#53): typeahead over the active release.
 *
 * An empty or too-short `q` is not an error: it answers `{ results: [] }`, so
 * a widget can call on every keystroke. When Tier 2 cannot answer in time the
 * results come back at street level with 200; when the engine cannot, the
 * request fails with 503 (`unavailable`). Every answer carries a
 * `Server-Timing` header with the duration of each pipeline stage it ran.
 *
 * Keys and limits (#74) and the edge cache (#62) wrap this action. Repeats
 * are answered from the in-process result cache (#60, app/Search/ResultCache.ts),
 * which sits after the key check and before billing, so a cached answer is
 * authenticated and billed like any other. A repeat the edge answered arrives
 * as a replay (app/Edge/origin.ts): it is billed, and answered with 204.
 */
export default new Action({
  name: 'SuggestAction',
  description: 'Address and street suggestions for a partial query',
  method: 'GET',

  validations: {
    q: {
      rule: schema.string().max(config.mapshq.suggest.maxLength),
      message: `q must be at most ${config.mapshq.suggest.maxLength} characters.`,
      description: 'The text typed so far. Empty or very short text answers `{ results: [] }` rather than an error.',
      example: '10 rue de rivoli',
    },
    ...documentedParams('proximity', 'lat', 'lng', 'bbox', 'countries', 'language', 'types', 'categories', 'limit', 'session_token', 'debug', 'format', 'fields'),
  },

  validationResponse: errors => validationProblem(errors, getTraceId()),
  responses: {
    200: { description: 'Suggestions: `{ results, attribution }` with ts-maps `GeocodingResult` items', schema: RESULT_ENVELOPE_SCHEMA },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'rate_limited', 'unavailable', 'internal_error'),
  },
  responseHeaders: {
    'Server-Timing': { description: 'Duration of each pipeline stage (parse, tier1, tier2, rank, format), and `cache;desc=hit` or `cache;desc=miss` for the result cache (#60); a hit lists no stages' },
    'X-MapsHQ-Release': { description: 'The data release that answered' },
    'X-MapsHQ-Degraded': { description: '`1` when house numbers could not be resolved and results are street level' },
    'X-MapsHQ-Billable': { description: '`session` (this call starts a billable session), `none` (part of one, or a free keyless public request) or `request` (no session_token)' },
    'X-MapsHQ-Access': { description: '`public` when answered under the free unauthenticated hourly allowance; absent on keyed requests' },
    'X-MapsHQ-Session': { description: '`new` when a session_token with history started a new billable session' },
    'X-MapsHQ-Cache': { description: '`edge` when the edge cache answered (#62, ADR 0011), `miss` when it looked and forwarded; absent when the edge did not look (an uncacheable request, or no edge in front). An edge answer carries no `X-MapsHQ-Billable`, `X-MapsHQ-Session` or `X-HQ-Usage`: it is billed when the edge replays it' },
  },

  async handle(request) {
    try {
      const q = String(request.get('q') ?? '')
      if (q.length > config.mapshq.suggest.maxLength)
        throw invalidParameter('q', `q must be at most ${config.mapshq.suggest.maxLength} characters`)

      // The edge already answered this request: bill it, as the middleware is doing, and search nothing (#62).
      if (isEdgeReplay(request)) {
        const maps = (request as { _maps?: Pick<MapsKeyContext, 'teamId' | 'demo'> })._maps
        const billing = await suggestCall(parseSessionToken(request.get('session_token')), maps?.teamId)
        noteDemoQuery(maps, billing.unit)
        Object.assign(request, { _billable: billing.unit, _resultCount: replayResultCount(request) })
        return replayResponse()
      }

      const { params: limits, countries } = config.mapshq
      // Without `proximity` or `CF-IPCountry`, the country of the caller's address is a soft bias (#157).
      const headerCountry = request.headers.get('cf-ipcountry')
      const localCountry = !headerCountry && config.mapshq.ip.biasSuggest && !request.get('proximity')
        ? countryOf(clientAddress(request as unknown as Request))
        : null
      const params = parseGeoParams(name => request.get(name) as string | null | undefined, {
        covered: countries,
        maxCountries: limits.maxCountries,
        maxLimit: limits.maxLimit,
        defaultLimit: limits.defaultLimit,
        // `CF-IPCountry` is trusted only behind the origin check (#93); a country this
        // process looked up itself from the caller's address needs no such check.
        originVerified: Boolean(localCountry),
        ipCountry: localCountry ?? headerCountry,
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
      const token = parseSessionToken(request.get('session_token'))
      const maps = (request as { _maps?: Pick<MapsKeyContext, 'teamId' | 'projectId' | 'key' | 'demo'> })._maps
      const isPublic = !maps && Boolean((request as { _mapsPublic?: MapsPublicContext })._mapsPublic)
      // The ranking breakdown: the playground, or a key with the `debug` scope (app/Search/debug.ts).
      const debug = debugAllowed(request as never)
      // Repeats are answered from the in-process cache (#60); debug answers never are.
      // The cache holds only the shared answer: a project's own overlays (#153) are merged after it.
      const deps = await suggestDeps()
      const [answer, overlayHits] = await Promise.all([
        cachedResults('suggest', cacheableQuery(q, params), deps.release, query => suggest({ ...query, ...(debug ? { debug: true, engine: engineDebugAllowed(request as never) } : {}) }, deps, suggestConfig()), { bypass: debug }),
        searchOverlays(maps?.projectId, q, {
          limit: params.limit,
          ...(params.countries ? { countries: params.countries } : {}),
          ...(params.bbox ? { bbox: params.bbox } : {}),
          ...(params.proximity ? { proximity: params.proximity } : {}),
        }),
      ])
      const { outcome } = answer
      const body = overlayHits.length
        ? { ...outcome.body, results: mergeOverlayResults(outcome.body.results, overlayHits, params.limit) }
        : outcome.body
      // Counted once the answer is known: a failed request is never billed (#75).
      // Keyless public requests spend their hourly IP budget in the limiter and are never billed.
      const billing = isPublic
        ? { unit: 'none' as const, restarted: false }
        : await suggestCall(token, maps?.teamId)
      if (!isPublic)
        noteDemoQuery(maps, billing.unit)
      Object.assign(request, { _billable: billing.unit })
      const headers = new Headers({
        'Content-Type': 'application/json',
        'Server-Timing': [serverTiming(outcome.timings), cacheTiming(answer)].filter(Boolean).join(', '),
        'Cache-Control': outcome.degraded || debug || overlayHits.length ? 'no-store' : 'private, max-age=60',
      })
      // The shared answer, the same for every caller the edge lets through, may be kept there (#62).
      // Keyless public answers stay out of shared CDN caches so the hourly per-IP limit is always enforced.
      const callerBiased = Boolean(localCountry) || String(request.get('proximity') ?? '').trim().toLowerCase() === 'ip'
      const customShape = format !== 'json' || fieldMask !== null
      markEdgeCacheable(headers, !isPublic && !customShape && !outcome.degraded && !debug && !overlayHits.length && !callerBiased, outcome.release)
      if (outcome.release)
        headers.set('X-MapsHQ-Release', outcome.release)
      if (outcome.degraded)
        headers.set('X-MapsHQ-Degraded', '1') // ADR 0004
      headers.set('X-MapsHQ-Billable', billing.unit)
      if (isPublic)
        headers.set('X-MapsHQ-Access', 'public')
      if (billing.restarted)
        headers.set('X-MapsHQ-Session', 'new') // the token's limit was reached, it was closed by a retrieve, or it went idle
      // For the request log (#102, app/Support/requestLog.ts).
      Object.assign(request, { _resultCount: body.results.length })
      return new Response(serializeGeocodeEnvelope(body, headers, format, fieldMask), { status: 200, headers })
    }
    catch (error) {
      // The router's id: the client's `X-Request-Id` when well-formed, else its own (#63).
      return problemResponse(error, getTraceId())
    }
  },
})
