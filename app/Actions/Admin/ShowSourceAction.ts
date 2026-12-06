import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { sourceDetail } from '../../Admin/pipeline'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/**
 * `GET /api/admin/sources/{id}` (#126): one data source with its release history and record counts, and the licence review's notes.
 * Staff only: the route sits behind `auth` and the `access-admin` gate.
 */
export default new Action({
  name: 'ShowSourceAction',
  description: 'One data source with its release history',
  method: 'GET',

  responses: {
    200: { description: '`{ source }`' },
    ...problemResponses('not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const id = Number(request.getParam('id'))
      const value = Number.isInteger(id) && id > 0 ? await sourceDetail(id) : null
      if (!value)
        throw new ApiError('not_found', `No such source: ${request.getParam('id')}`)
      return json({ source: value })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
