import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { getTraceId } from '@stacksjs/router'
import { schema } from '@stacksjs/validation/runtime'
import { parseInclude, withIncludes } from '../../Search/Lookup/include'
import { parseGeoParams, parsePoint } from '../../Search/params'
import { documentedParams } from '../../Search/paramDocs'
import { RESULT_ENVELOPE_SCHEMA } from '../../Search/resultSchema'
import { DEFAULT_REVERSE_CONFIG, reverse } from '../../Search/reverse'
import { activeRelease, reverseDeps } from '../../Search/runtime'
import { invalidParameter, problemResponse, problemResponses, validationProblem } from '../../Support/ApiError'
import { parseFieldMask, parseResponseFormat, serializeGeocodeEnvelope } from '../../Support/responseFormat'

/**
 * `GET /v1/reverse` (#140, #56): address-level reverse geocoding from Tier 2
 * zoom-16 quadkey cells, falling back to the nearest street centroid and then
 * to the nearest populated place. `X-MapsHQ-Precision` reports the level
 * returned (`poi`, `address`, `street`, `postcode`, or `place`).
 */
export default new Action({
  name: 'ReverseAction',
  description: 'Nearest address, street or place for a coordinate (reverse geocoding)',
  method: 'GET',

  validations: {
    lat: { rule: schema.number().min(-90).max(90), message: 'lat must be a number from -90 to 90.', description: 'Latitude of the point to describe, in decimal degrees.', example: 48.8606 },
    lng: { rule: schema.number().min(-180).max(180), message: 'lng must be a number from -180 to 180.', description: 'Longitude of the point to describe, in decimal degrees.', example: 2.3376 },
    ...documentedParams('radius', 'language', 'types', 'categories', 'limit', 'include', 'format', 'fields'),
  },
  validationResponse: errors => validationProblem(errors, getTraceId()),
  responses: {
    200: { description: 'Nearest features: `{ results, attribution }` with ts-maps `GeocodingResult` items, closest first', schema: RESULT_ENVELOPE_SCHEMA },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'unavailable', 'internal_error'),
  },
  responseHeaders: {
    'X-MapsHQ-Precision': { description: 'Precision achieved for this response: `poi` (with `types=poi`), `address`, `street`, `postcode`, or `place`' },
    'X-MapsHQ-Degraded': { description: '`1` when the address store could not be read and the result may be coarser than usual' },
  },

  async handle(request) {
    try {
      const point = parsePoint(name => request.get(name) as string | null | undefined)
      const format = parseResponseFormat(request.get('format'))
      const fieldMask = parseFieldMask(request.get('fields'))
      const includes = parseInclude(request.get('include'))
      const { maxLimit, defaultLimit, maxCountries } = config.mapshq.params
      const reverseCfg = config.mapshq.reverse
      const geo = parseGeoParams(
        name => (name === 'language' || name === 'types' || name === 'categories' || name === 'limit' ? request.get(name) as string | null | undefined : undefined),
        {
          covered: config.mapshq.countries,
          maxCountries,
          maxLimit,
          defaultLimit,
          poi: config.mapshq.poi.enabled,
        },
      )

      const rawRadius = String(request.get('radius') ?? '').trim()
      let radiusMeters = reverseCfg.defaultRadiusMeters
      if (rawRadius) {
        if (!/^\d+(?:\.\d{1,3})?$/.test(rawRadius))
          throw invalidParameter('radius', `radius must be a number from 1 to ${reverseCfg.maxRadiusMeters}`)
        radiusMeters = Number(rawRadius)
        if (!Number.isFinite(radiusMeters) || radiusMeters <= 0 || radiusMeters > reverseCfg.maxRadiusMeters)
          throw invalidParameter('radius', `radius must be a number from 1 to ${reverseCfg.maxRadiusMeters}`)
      }

      const { precision, degraded, ...body } = await reverse(point, geo.limit, await reverseDeps(), {
        ...DEFAULT_REVERSE_CONFIG,
        radiusMeters,
        streetFallbackMeters: reverseCfg.streetFallbackMeters,
        maxMeters: reverseCfg.placeFallbackMeters,
        ...(geo.types ? { types: geo.types } : {}),
        ...(geo.categories ? { categories: geo.categories } : {}),
        ...(geo.language ? { language: geo.language } : {}),
      })
      const headers = new Headers({
        'Content-Type': 'application/json',
        'X-MapsHQ-Precision': precision,
        'Cache-Control': degraded ? 'no-store' : 'private, max-age=300',
      })
      if (degraded) {
        headers.set('X-MapsHQ-Degraded', '1')
        log.warn(`[reverse] the address store did not answer (${degraded})`)
      }
      const release = activeRelease()
      if (release)
        headers.set('X-MapsHQ-Release', release.id)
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
