import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { coverageOverview } from '../../Admin/pipeline'
import { problemResponse, problemResponses } from '../../Support/ApiError'

const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/**
 * `GET /api/admin/coverage` (#126): per country, the latest build's counts and level against the published build before it, with regressions flagged.
 * Staff only: the route sits behind `auth` and the `access-admin` gate.
 */
export default new Action({
  name: 'AdminCoverageAction',
  description: 'Coverage changes of the latest build',
  method: 'GET',

  responses: {
    200: { description: '`{ build, comparedWith, countries }`' },
    ...problemResponses('internal_error'),
  },

  async handle() {
    try {
      return json(await coverageOverview())
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
