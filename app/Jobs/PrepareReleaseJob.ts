import { Job } from '@stacksjs/queue'
import { runPrepare } from '../Data/releaseControl'

/**
 * Prepare a release on this box without switching to it (#99): verify, load
 * and canary, as `maps:publish` does before its switch. Queued by
 * `POST /api/internal/release/prepare` from the primary, which reads the
 * outcome back; it can run as long as an index import, and is not retried, so
 * a failure is reported rather than repeated.
 */
export default new Job({
  name: 'PrepareReleaseJob',
  description: 'Verify, load and canary an index release on this box without switching to it',
  // The queue whose one worker allows a full import and canary, as PublishReleaseJob's.
  queue: 'releases',
  tries: 1,
  timeout: 3 * 60 * 60,

  async handle(payload: { release: string, region?: string }) {
    await runPrepare(payload.release, payload.region)
  },
})
