import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { listSources } from '../../Admin/pipeline'
import { problemResponse, problemResponses } from '../../Support/ApiError'

const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/**
 * `GET /api/admin/sources` (#126): every data source with its licence, credit line, status and latest release.
 * Staff only: the route sits behind `auth` and the `access-admin` gate.
 */
export default new Action({
  name: 'ListSourcesAction',
  description: 'Data sources with their latest release',
  method: 'GET',

  responses: {
    200: { description: '`{ sources }`' },
    ...problemResponses('internal_error'),
  },

  async handle() {
    try {
      return json({ sources: await listSources() })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
