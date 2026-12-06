import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { countryExamples } from '../../Coverage/examples'
import { cachedJson } from '../../Coverage/http'
import { countryReport, coverageReport } from '../../Coverage/report'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /api/coverage/{country}` (#128): one country's entry of the coverage
 * report, with the release it describes and example queries the release
 * answers with the expected result first. 404 for a country that is neither a
 * launch country nor in the live release.
 */
export default new Action({
  name: 'ShowCountryCoverageAction',
  description: 'One country of the coverage report',
  method: 'GET',

  responses: {
    200: { description: '`{ release, refreshedAt, country, examples }`: `country` as in the coverage report, `examples` as `[{ q, result }]`' },
    304: { description: 'Unchanged since the ETag sent in If-None-Match' },
    ...problemResponses('not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const code = String(request.getParam('country') ?? '')
      const country = /^[a-z]{2}$/i.test(code) ? await countryReport(code) : null
      if (!country)
        throw new ApiError('not_found', `MapsHQ has no coverage entry for "${code}"; GET /api/coverage.json lists every country`)
      const [{ release, refreshedAt }, examples] = await Promise.all([coverageReport(), countryExamples(country.code)])
      return cachedJson(request as unknown as Request, { release, refreshedAt, country, examples }, { release })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
