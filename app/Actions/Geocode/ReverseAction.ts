import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { schema } from '@stacksjs/validation/runtime'
import { parseGeoParams } from '../../Search/params'
import { DEFAULT_REVERSE_CONFIG, REVERSE_PRECISION, reverse } from '../../Search/reverse'
import { activeRelease, reverseDeps } from '../../Search/runtime'
import { invalidParameter, problemResponse, problemResponses, validationProblem } from '../../Support/ApiError'

/** A coordinate parameter, required and within `max`. */
function coordinate(raw: unknown, param: 'lat' | 'lng', max: number): number {
  const text = String(raw ?? '').trim()
  if (!text) throw invalidParameter(param, `${param} is required`)
  if (!/^-?\d{1,3}(?:\.\d{1,12})?$/.test(text) || Math.abs(Number(text)) > max)
    throw invalidParameter(param, `${param} must be a number from -${max} to ${max}`)
  return Number(text)
}

/**
 * `GET /v1/reverse` (#56): the places nearest a point, on the Gazetteer
 * contract ts-maps' `GazetteerGeocoder.reverse` calls. Place-level until #140:
 * `X-MapsHQ-Precision: place` says so. A point far from any place answers
 * `{ results: [] }` with 200.
 */
export default new Action({
  name: 'ReverseAction',
  description: 'The places nearest a point (place-level reverse geocoding)',
  method: 'GET',

  validations: {
    lat: { rule: schema.number().min(-90).max(90), message: 'lat must be a number from -90 to 90.' },
    lng: { rule: schema.number().min(-180).max(180), message: 'lng must be a number from -180 to 180.' },
  },
  validationResponse: errors => validationProblem(errors, getTraceId()),
  responses: {
    200: { description: 'Nearest places: `{ results, attribution }` with ts-maps `GeocodingResult` items, closest first' },
    ...problemResponses('invalid_parameter', 'unavailable', 'internal_error'),
  },
  responseHeaders: {
    'X-MapsHQ-Precision': { description: '`place` until address-level reverse geocoding (#140)' },
  },

  async handle(request) {
    try {
      const point = { lat: coordinate(request.get('lat'), 'lat', 90), lng: coordinate(request.get('lng'), 'lng', 180) }
      const rawLimit = String(request.get('limit') ?? '').trim()
      const { maxLimit, defaultLimit, maxCountries } = config.mapshq.params
      if (rawLimit && (!/^\d{1,3}$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > maxLimit))
        throw invalidParameter('limit', `limit must be an integer from 1 to ${maxLimit}`)
      const geo = parseGeoParams(name => (name === 'language' ? request.get(name) as string | null | undefined : undefined), {
        covered: config.mapshq.countries,
        maxCountries,
        maxLimit,
        defaultLimit,
      })
      const body = await reverse(point, rawLimit ? Number(rawLimit) : defaultLimit, await reverseDeps(), {
        ...DEFAULT_REVERSE_CONFIG,
        ...(geo.language ? { language: geo.language } : {}),
      })
      const headers = new Headers({
        'Content-Type': 'application/json',
        'X-MapsHQ-Precision': REVERSE_PRECISION,
        'Cache-Control': 'private, max-age=300',
      })
      const release = activeRelease()
      if (release)
        headers.set('X-MapsHQ-Release', release.id)
      // For the request log (#102, app/Support/requestLog.ts).
      Object.assign(request, { _resultCount: body.results.length })
      return new Response(JSON.stringify(body), { status: 200, headers })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
