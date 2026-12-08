import { Job } from '@stacksjs/queue'
import { checkTileFreshness } from '../Tiles/freshness'

/** Hourly scheduled tile freshness & planet build-failure check (#170). */
export default new Job({
  name: 'CheckTileFreshnessJob',
  description: 'Check TileJSON freshness, expected vector layers, sample tiles and build status (#170)',
  queue: 'default',
  tries: 1,
  async handle() {
    return await checkTileFreshness()
  },
})
