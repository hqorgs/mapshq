import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { liveRelease } from '../../Admin/pipeline'
import { problemResponse, problemResponses } from '../../Support/ApiError'

const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/**
 * `GET /api/admin/release` (#126): the release this box serves, from the release pointer, with its build.
 * Staff only: the route sits behind `auth` and the `access-admin` gate.
 */
export default new Action({
  name: 'LiveReleaseAction',
  description: 'The live release',
  method: 'GET',

  responses: {
    200: { description: '`{ release, dir, activatedAt, serving, build }`' },
    ...problemResponses('internal_error'),
  },

  async handle() {
    try {
      return json(await liveRelease())
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
