import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { buildEstimate } from '../../Admin/builds'
import { listBuilds } from '../../Admin/pipeline'
import { problemResponse, problemResponses } from '../../Support/ApiError'

const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/**
 * `GET /api/admin/builds` (#126): the latest index builds, newest first, with their status, duration, source releases and artifact totals.
 * Staff only: the route sits behind `auth` and the `access-admin` gate.
 */
export default new Action({
  name: 'ListBuildsAction',
  description: 'Index builds, newest first',
  method: 'GET',

  responses: {
    200: { description: '`{ builds, estimate }`: the builds, and what starting one would cost' },
    ...problemResponses('internal_error'),
  },

  async handle() {
    try {
      return json({ builds: await listBuilds(), estimate: buildEstimate() })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
