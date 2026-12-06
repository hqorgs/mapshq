import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { cachedJson } from '../../Coverage/http'
import { coverageMap } from '../../Coverage/report'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /api/coverage.geojson` (#128): the coverage map's data, one country
 * outline per reported country with its `code`, `name` and `level`, for the
 * live release. 404 when the release was built without outlines; the
 * coverage report itself does not depend on them.
 */
export default new Action({
  name: 'CoverageMapAction',
  description: 'Country outlines coloured by coverage level, as GeoJSON',
  method: 'GET',

  responses: {
    200: { description: 'A GeoJSON FeatureCollection; each feature has `code`, `name` and `level`' },
    304: { description: 'Unchanged since the ETag sent in If-None-Match' },
    ...problemResponses('not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const map = await coverageMap()
      if (!map)
        throw new ApiError('not_found', 'The live release has no country outlines; GET /api/coverage.json has the coverage itself')
      return cachedJson(request as unknown as Request, map, { release: map.release, contentType: 'application/geo+json' })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
