import { Job } from '@stacksjs/queue'
import { sendToOps } from '../Data/BuildReport'
import { checkTileFreshness, tileAlertMail } from '../Tiles/freshness'

/**
 * Hourly scheduled tile freshness & planet build-failure check (#170). When
 * the tiles go bad or recover it mails ops (`MAPS_REFRESH_REPORT_EMAIL`);
 * StatusHQ watches the result through `GET /api/health/tiles` (#107).
 */
export default new Job({
  name: 'CheckTileFreshnessJob',
  description: 'Check TileJSON freshness, expected vector layers, sample tiles and build status (#170)',
  queue: 'default',
  tries: 1,
  async handle() {
    return await checkTileFreshness({ onAlert: async (event) => { await sendToOps(tileAlertMail(event)) } })
  },
})
