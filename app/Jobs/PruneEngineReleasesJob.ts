import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { pruneEngineReleases } from '../Search/publish'

/**
 * Hourly, from app/Scheduler.ts (#41): drop index releases the engine still
 * holds but nothing serves. The release a swap replaced is kept for
 * `release.keepPreviousHours` so `maps:rollback` is instant; each release
 * holds a full copy of the index in Typesense's memory.
 */
export default new Job({
  name: 'PruneEngineReleasesJob',
  description: 'Drop index releases the search engine holds but no longer serves',
  queue: 'default',
  tries: 1,
  timeout: 300,

  async handle() {
    const dropped = await pruneEngineReleases()
    if (dropped.length)
      log.info(`[job] PruneEngineReleasesJob: dropped ${dropped.join(', ')}`)
    return { dropped }
  },
})
