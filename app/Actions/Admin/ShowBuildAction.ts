import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { buildDetail } from '../../Admin/pipeline'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/**
 * `GET /api/admin/builds/{id}` (#126): one build with its per-country steps, source releases, artifacts and checksums, and its coverage against the published build before it.
 * Staff only: the route sits behind `auth` and the `access-admin` gate.
 */
export default new Action({
  name: 'ShowBuildAction',
  description: 'One index build in full',
  method: 'GET',

  responses: {
    200: { description: '`{ build }`' },
    ...problemResponses('not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const id = Number(request.getParam('id'))
      const value = Number.isInteger(id) && id > 0 ? await buildDetail(id) : null
      if (!value)
        throw new ApiError('not_found', `No such build: ${request.getParam('id')}`)
      return json({ build: value })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
