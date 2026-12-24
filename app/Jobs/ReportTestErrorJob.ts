import { Job } from '@stacksjs/queue'
import { MapsTestError } from '../Support/testError'

/** A job that always fails, for `buddy maps:test-error --job` (#100): its one attempt must reach BugHQ. */
export default new Job({
  name: 'ReportTestErrorJob',
  description: 'Fail on purpose, to check that a failed queue job reaches BugHQ (#100)',
  queue: 'default',
  tries: 1,
  timeout: 10,

  async handle(payload: { marker: string }) {
    throw new MapsTestError(`Deliberate test error from a queue job (${payload.marker})`)
  },
})
