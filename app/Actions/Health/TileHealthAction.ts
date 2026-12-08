import { Action } from '@stacksjs/actions/runtime'
import { healthResponse, tileHealth } from '../../Health/monitoring'

/**
 * `GET /api/health/tiles` (#107): what the hourly tile check (#170) last
 * found at tiles.mapshq.org. 503 when the tiles failed it, are older than
 * `tileFreshness.maxAgeDays`, the planet build reported a failure, or no
 * check ran recently, so StatusHQ alerts on any of them.
 */
export default new Action({
  name: 'TileHealthAction',
  description: 'The latest tile freshness check, for StatusHQ',
  method: 'GET',

  responses: {
    200: { description: '`{ ok, status, checkedAt, planetDate, ageDays, buildStatus, reason }`, status `ok`' },
    503: { description: 'The same body, with status `degraded`, `failed` or `unchecked`' },
  },

  async handle() {
    return healthResponse(await tileHealth())
  },
})
