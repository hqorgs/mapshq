import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { checkRefreshFreshness, decideRefresh } from '../Data/Refresh'
import RefreshIndexJob from './RefreshIndexJob'

/**
 * The daily refresh check (#42): when Overture has a release newer than any
 * build was pinned to and no build holds the refresh lock, queue its build
 * (RefreshIndexJob). Also raises the stale-data alert when nothing has been
 * published within `config.mapshq.refresh.staleDays`.
 */
export default new Job({
  name: 'CheckSourceReleasesJob',
  description: 'Look for a newer Overture release and start the scheduled refresh',
  queue: 'default',
  tries: 1,
  timeout: 120,

  async handle() {
    const decision = await decideRefresh()
    if (decision.action === 'disabled') {
      log.info(`[job] CheckSourceReleasesJob: ${decision.reason}`)
      return decision
    }
    if (decision.action === 'start') {
      log.info(`[job] CheckSourceReleasesJob: Overture ${decision.overture} is newer than ${decision.pinned ?? 'any release built'}; queueing its refresh`)
      await RefreshIndexJob.dispatch({ overture: decision.overture })
    }
    else {
      log.info(`[job] CheckSourceReleasesJob: ${decision.reason}`)
    }
    const freshness = await checkRefreshFreshness()
    if (freshness.stale)
      log.warn(`[job] CheckSourceReleasesJob: no build published in ${freshness.ageDays === null ? 'any time' : `${Math.floor(freshness.ageDays)} days`}`)
    return decision
  },
})
