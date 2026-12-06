import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { pruneAuditLog } from '../Audit/log'

/**
 * Daily, from app/Scheduler.ts (#85): delete audit log entries older than
 * `config.mapshq.privacy.retention.auditLogDays`, the period the privacy
 * policy states.
 */
export default new Job({
  name: 'PruneAuditLogJob',
  description: 'Delete audit log entries past their retention period',
  queue: 'default',
  tries: 3,
  timeout: 300,

  async handle() {
    const deleted = await pruneAuditLog()
    if (deleted > 0)
      log.info(`[job] PruneAuditLogJob: deleted ${deleted} audit log entr${deleted === 1 ? 'y' : 'ies'}`)
  },
})
