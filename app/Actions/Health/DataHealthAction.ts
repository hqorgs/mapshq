import { Action } from '@stacksjs/actions/runtime'
import { dataFreshness, healthResponse } from '../../Health/monitoring'

/**
 * `GET /api/health/data` (#107): the live release, when its build finished
 * and its counts per country. 503 when no release is live or it is older
 * than the refresh allows (`refresh.staleDays`), so StatusHQ alerts on a
 * stale index. Public: the coverage page shows the same counts.
 */
export default new Action({
  name: 'DataHealthAction',
  description: 'Freshness of the live address release, for StatusHQ',
  method: 'GET',

  responses: {
    200: { description: '`{ ok, state, release, build, ageDays, staleAfterDays, countries, totals }`, state `fresh`' },
    503: { description: 'The same body, with state `stale` or `none`' },
  },

  async handle() {
    return healthResponse(await dataFreshness())
  },
})
