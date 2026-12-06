import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { cachedJson } from '../../Coverage/http'
import { coverageReport } from '../../Coverage/report'
import { problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /api/coverage.json` (#128): the public coverage report for the live
 * release, every country with its level, counts, sources and known gaps.
 * Validates against `GET /api/coverage.schema.json`. Open to anyone, and to
 * any origin: it is what the coverage page shows.
 */
export default new Action({
  name: 'ListCoverageAction',
  description: 'Per-country coverage of the live release: level, counts, sources, licences and known gaps',
  method: 'GET',

  responses: {
    200: { description: 'The coverage report (docs/api/coverage.schema.json)' },
    304: { description: 'Unchanged since the ETag sent in If-None-Match' },
    ...problemResponses('internal_error'),
  },

  async handle(request) {
    try {
      const report = await coverageReport()
      return cachedJson(request as unknown as Request, report, { release: report.release })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
