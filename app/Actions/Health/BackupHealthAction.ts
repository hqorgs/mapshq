import { Action } from '@stacksjs/actions/runtime'
import { healthResponse } from '../../Health/monitoring'
import { readBackupHealth } from '../../Support/backups'

/**
 * `GET /api/health/backup` (#95): StatusHQ monitor on backup freshness and the
 * latest throwaway restore verification. Returns 200 when a fresh verified
 * backup exists and 503 when missing, stale, or failed.
 */
export default new Action({
  name: 'BackupHealthAction',
  description: 'Latest database backup freshness and restore verification status, for StatusHQ (#95)',
  method: 'GET',

  responses: {
    200: { description: 'Fresh verified backup report' },
    503: { description: 'Backup is missing, stale, or failed verification' },
  },

  async handle() {
    return healthResponse(readBackupHealth())
  },
})
