import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { liveRelease } from '../../Admin/pipeline'
import { resultCacheStats } from '../../Search/ResultCache'
import { problemResponse, problemResponses } from '../../Support/ApiError'

const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/**
 * `GET /api/admin/release` (#126): the release this box serves, from the release pointer, with its build,
 * and this process's result cache counters (#60): hits, misses, hit rate, entries, bytes and evictions.
 * Staff only: the route sits behind `auth` and the `access-admin` gate.
 */
export default new Action({
  name: 'LiveReleaseAction',
  description: 'The live release',
  method: 'GET',

  responses: {
    200: { description: '`{ release, dir, activatedAt, serving, build, resultCache }`' },
    ...problemResponses('internal_error'),
  },

  async handle() {
    try {
      const [release, resultCache] = await Promise.all([liveRelease(), resultCacheStats()])
      return json({ ...release, resultCache })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
