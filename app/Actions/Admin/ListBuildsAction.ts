import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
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
    200: { description: '`{ builds }`' },
    ...problemResponses('internal_error'),
  },

  async handle() {
    try {
      return json({ builds: await listBuilds() })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
