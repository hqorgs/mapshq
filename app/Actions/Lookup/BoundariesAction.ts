import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { BOUNDARY_DATASET } from '../../Data/Boundaries'
import { parseLanguage, parsePoint } from '../../Search/params'
import { boundaryLookup, parseLevels } from '../../Search/Lookup/BoundaryLookup'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/boundaries?lat=&lng=` (#155): the administrative areas a point is
 * in, country first and down to the neighbourhood where the data has one,
 * each as `{ level, id, name, iso_code }`.
 *
 * `levels` keeps only the levels asked for; `language` picks the names. A
 * point outside every launch country (open sea, or a country not covered)
 * gets an empty list. Borders are simplified per level, so a point within
 * the level's tolerance of one may get either side, always the same one
 * (docs/api/boundaries.md).
 */
export default new Action({
  name: 'BoundariesAction',
  description: 'The administrative areas at a point, from country to neighbourhood',
  method: 'GET',

  responses: {
    200: { description: '`{ boundaries: [{ level, id, name, iso_code }], attribution }`, country first' },
    ...problemResponses('invalid_parameter', 'unavailable', 'internal_error'),
  },
  responseHeaders: {
    'X-MapsHQ-Boundaries': { description: 'The Overture release the boundaries came from, such as 2026-11-18.0' },
  },

  async handle(request) {
    try {
      const get = (name: string) => request.get(name) as string | null | undefined
      const rawPoint = get('point')
      const point = rawPoint && !get('lat') && !get('lng')
        ? (() => {
            const [latStr, lngStr] = String(rawPoint).split(',')
            return parsePoint(k => (k === 'lat' ? latStr : k === 'lng' ? lngStr : undefined))
          })()
        : parsePoint(get)
      const levels = parseLevels(request.get('levels'))
      const language = parseLanguage(get)
      const lookup = boundaryLookup()
      if (!lookup)
        throw new ApiError('unavailable', 'The active release has no boundary index', { retryAfter: 300 })
      const boundaries = lookup.lookup(point.lat, point.lng, { ...(levels ? { levels } : {}), ...(language ? { language } : {}) })
      return new Response(JSON.stringify({ boundaries, attribution: BOUNDARY_DATASET.attribution }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          // The answer changes only with a release.
          'Cache-Control': 'private, max-age=3600',
          'X-MapsHQ-Boundaries': lookup.version,
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
