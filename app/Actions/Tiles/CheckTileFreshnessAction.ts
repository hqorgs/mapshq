import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { checkTileFreshness } from '../../Tiles/freshness'
import { problemResponse } from '../../Support/ApiError'

/**
 * `CheckTileFreshnessAction` (#170): runs the consumer-side tile freshness
 * and build-status monitor and returns the recorded health summary.
 */
export default new Action({
  name: 'CheckTileFreshnessAction',
  description: 'Check TileJSON validity, planet age, sample tiles and build status',
  method: 'GET',

  async handle() {
    try {
      const report = await checkTileFreshness()
      return new Response(JSON.stringify(report), {
        status: report.status === 'ok' ? 200 : 503,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
