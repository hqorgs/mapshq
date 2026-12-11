import type { OptionalPart } from '../Data/Assemble'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { startRefresh } from '../Data/Refresh'

export interface RefreshIndexPayload {
  /** The Overture release to build; the build's release id is the same. */
  overture: string
  /** Per staging mapping, a local copy of the release's files (as `maps:build --input`). */
  inputs?: Record<string, string>
  /** Release-wide parts to leave out (as `maps:build --without`). */
  without?: OptionalPart[]
}

/**
 * Starts the scheduled refresh build of one Overture release (#42): its
 * countries as a batch on the builds queue, then assembly, the release gate,
 * and upload when `config.mapshq.refresh.publish` is `auto`. Refused while
 * another build holds the refresh lock. app/Data/Refresh.ts has the details.
 */
export default new Job({
  name: 'RefreshIndexJob',
  description: 'Start the scheduled build, gate and publication of a new Overture release',
  // It starts the build: in production it waits for the builder machine (#38)
  // to come up, longer than the default queue allows.
  queue: 'releases',
  tries: 1,
  timeout: 10 * 60,

  async handle(payload: RefreshIndexPayload) {
    const result = await startRefresh(payload.overture, { inputs: payload.inputs, without: payload.without })
    if (result.started)
      log.info(`[job] RefreshIndexJob ${result.release}: build #${result.buildId} started; ${result.dispatched.join(', ') || 'nothing left to build'}`)
    else
      log.warn(`[job] RefreshIndexJob ${payload.overture}: not started, ${result.reason}`)
    return result
  },
})
