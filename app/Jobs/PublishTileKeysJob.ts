import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { publishTileKeys } from '../Tiles/keyStatus'

/**
 * The key-status store tiles.mapshq.org checks keys against (#159,
 * app/Tiles/keyStatus.ts), brought in line with the database: every five
 * minutes from app/Scheduler.ts, and soon after a key or a suspension changes
 * (app/Listeners/Tiles/PublishTileKeys.ts).
 */
export default new Job({
  name: 'PublishTileKeysJob',
  description: 'Publish which keys may load tiles to the tiles Worker\'s key store',
  queue: 'default',
  tries: 3,
  backoff: [10, 30, 60],
  timeout: 120,

  async handle() {
    const result = await publishTileKeys()
    if (result.skipped)
      return
    if (result.written || result.removed)
      log.info(`[job] PublishTileKeysJob: wrote ${result.written}, removed ${result.removed}, ${result.unchanged} unchanged`)
  },
})
