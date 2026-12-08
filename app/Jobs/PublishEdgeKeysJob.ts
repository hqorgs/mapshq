import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { publishEdgeKeys } from '../Edge/keyStore'

/**
 * The key store the API edge Worker checks keys against (#62,
 * app/Edge/keyStore.ts), brought in line with the database and the release
 * pointer: every five minutes from app/Scheduler.ts, and soon after a key, a
 * suspension, a plan, an overlay or the release changes (app/Edge/queue.ts).
 */
export default new Job({
  name: 'PublishEdgeKeysJob',
  description: 'Publish which keys the API edge cache may answer for, and the live release, to its key store',
  queue: 'default',
  tries: 3,
  backoff: [10, 30, 60],
  timeout: 120,

  async handle() {
    const result = await publishEdgeKeys()
    if (result.skipped)
      return
    if (result.written || result.removed)
      log.info(`[job] PublishEdgeKeysJob: wrote ${result.written}, removed ${result.removed}, ${result.unchanged} unchanged`)
  },
})
