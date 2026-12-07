import { Action } from '@stacksjs/actions/runtime'
import { statusSummary } from '../../Status/summary'

/**
 * `GET /api/status` (#106): MapsHQ's current status as StatusHQ sees it, for
 * the dashboard's badge (resources/components/StatusBadge.stx). Public: it
 * says no more than the status page does. Read at most once a minute per
 * process (app/Status/summary.ts), and cacheable for as long.
 */
export default new Action({
  name: 'GetStatusAction',
  description: 'The current service status, summarised from StatusHQ',
  method: 'GET',

  responses: {
    200: { description: '`{ state, url, monitors, down, checkedAt }`; `state` is operational, degraded, outage or unknown' },
  },

  async handle() {
    const summary = await statusSummary()
    return new Response(JSON.stringify(summary), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' },
    })
  },
})
