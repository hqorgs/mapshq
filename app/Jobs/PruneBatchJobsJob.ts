import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { pruneBatchJobs } from '../Search/batch'

/**
 * Deletes batch geocoding jobs and NDJSON result files older than
 * `config.mapshq.privacy.retention.batchFilesDays` (7 days).
 */
export default new Job({
  name: 'PruneBatchJobsJob',
  description: 'Remove expired batch geocoding jobs and result files',
  queue: 'default',
  tries: 1,
  timeout: 120,

  async handle() {
    const removed = await pruneBatchJobs()
    if (removed > 0)
      log.info(`[job] PruneBatchJobsJob: removed ${removed} expired batch job(s)`)
  },
})
