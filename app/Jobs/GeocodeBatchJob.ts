import type { JobMiddlewareContext } from '@stacksjs/queue'
import { config } from '@stacksjs/config'
import { Job } from '@stacksjs/queue'
import { failBatchJob, runBatchJob } from '../Search/batch'

export interface GeocodeBatchPayload {
  /** The batch's public id (`batch_…`). */
  batchId: string
}

/**
 * Runs one batch geocoding job (#142, app/Search/batch.ts), queued by
 * `POST /v1/batch`.
 *
 * A retry resumes after the last result line written, so an attempt cut off
 * by a crash or a deploy costs only the chunk it was on. The lease keeps the
 * job reserved while the worker lives, however long a large batch takes, and
 * lets another worker take it over within a minute of one dying. When the
 * last attempt fails, the batch is marked failed, its unrun rows go back to
 * the team's allowance and the team's endpoints get `batch.failed`.
 */
export default new Job<GeocodeBatchPayload>({
  name: 'GeocodeBatchJob',
  description: 'Geocode the rows of a batch job and write their results',
  queue: 'default',
  tries: 3,
  backoff: [30, 120],
  timeout: Number(config.mapshq.batch.timeoutSeconds || 3600),
  lease: { ttlSeconds: 60 },
  middleware: [
    async (job: JobMiddlewareContext, next: () => Promise<void> | void) => {
      try {
        await next()
      }
      catch (error) {
        if (job.attempt >= job.maxTries)
          await failBatchJob((job.payload as GeocodeBatchPayload).batchId, error)
        throw error
      }
    },
  ],

  async handle(payload: GeocodeBatchPayload) {
    await runBatchJob(payload.batchId)
  },
})
