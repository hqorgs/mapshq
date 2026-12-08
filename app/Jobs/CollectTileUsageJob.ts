import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { collectTileUsage } from '../Tiles/usage'

/**
 * Tile usage per key and hour (#160, app/Tiles/usage.ts), read from the
 * Analytics Engine dataset the tiles Worker writes to: every ten minutes
 * from app/Scheduler.ts. Each run rewrites the hours it reads, so a retry or
 * an overlapping run never counts twice.
 */
export default new Job({
  name: 'CollectTileUsageJob',
  description: 'Collect tile requests per API key from the tiles Worker\'s usage dataset',
  queue: 'default',
  tries: 3,
  backoff: [30, 120, 300],
  timeout: 300,

  async handle() {
    const result = await collectTileUsage()
    if (result.skipped)
      return
    if (result.written || result.unknownKeys)
      log.info(`[job] CollectTileUsageJob: ${result.written} key-hour(s) from ${result.from} to ${result.to}${result.unknownKeys ? `, ${result.unknownKeys} unknown key hash(es)` : ''}`)
  },
})
