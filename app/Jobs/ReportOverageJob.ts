import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { reportOverage } from '../Billing/overage'

/**
 * Overage billing (#79, app/Billing/overage.ts), hourly from app/Scheduler.ts:
 * every closed day's units past a paid team's allowance go to Stripe as meter
 * events. Safe to run in several places at once, and to re-run after a
 * failure: a reported day is recorded and its meter event identifier is the
 * day. A refused report fails the job, so the queue and BugHQ see it; the
 * other teams' days were reported regardless.
 */
export default new Job({
  name: 'ReportOverageJob',
  description: 'Report paid teams\' usage past their allowance to Stripe',
  queue: 'default',
  tries: 1,
  timeout: 600,

  async handle() {
    const days = await reportOverage()
    const reported = days.filter(d => d.status === 'reported' && d.quantity > 0)
    if (reported.length > 0)
      log.info(`[job] ReportOverageJob: ${reported.reduce((sum, d) => sum + d.quantity, 0)} overage unit(s) over ${reported.length} team-day(s)`)
    const failed = days.filter(d => d.status === 'failed')
    if (failed.length > 0)
      throw new Error(`ReportOverageJob: ${failed.length} day(s) could not be reported; the next run retries them. First: ${failed[0]!.error}`)
  },
})
