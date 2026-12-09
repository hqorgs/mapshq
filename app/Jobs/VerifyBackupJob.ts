import { Job } from '@stacksjs/queue'
import { runBackupVerification } from '../Support/backups'

/**
 * Daily backup restore verification job (#95): restores the newest database dump
 * into a throwaway database, validates row counts, updates `/api/health/backup`,
 * and alerts loudly through BugHQ on any missing, stale, or corrupt backup.
 */
export default new Job({
  name: 'VerifyBackupJob',
  description: 'Restore latest backup dump into a throwaway database and verify row counts (#95)',
  queue: 'default',
  tries: 1,
  timeout: 180,

  async handle(payload?: { backupDir?: string, statePath?: string, maxAgeHours?: number }) {
    return await runBackupVerification(payload ?? {})
  },
})
