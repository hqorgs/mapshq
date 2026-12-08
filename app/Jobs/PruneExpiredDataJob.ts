import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { pruneExpiredData } from '../Support/retention'

/**
 * Daily, from app/Scheduler.ts (#112): expired connect codes, and any rows
 * of teams that no longer exist, such as usage flushed just after a deletion
 * (app/Support/retention.ts). Deleting a team erases its data at once; this
 * makes sure nothing outlives `privacy.retention.closedAccountDays`.
 */
export default new Job({
  name: 'PruneExpiredDataJob',
  description: 'Delete expired connect codes and rows left by deleted teams',
  queue: 'default',
  tries: 3,
  timeout: 600,

  async handle() {
    const report = await pruneExpiredData()
    const teams = report.orphanedTeams.length
    if (report.connectCodes || teams)
      log.info(`[job] PruneExpiredDataJob: ${report.connectCodes} connect code(s), ${teams} deleted team(s)`)
    return report
  },
})
