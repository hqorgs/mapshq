import { defineListener } from '@stacksjs/events'
import { mailBatchEnded } from '../../Support/batch-mail'

/** `batch:failed` → an email to the person behind the job (#143), unless `notify.email` is off. */
export default defineListener({
  listensTo: 'batch:failed',
  async handle(event) {
    if (!event.notify.email)
      return
    await mailBatchEnded({ outcome: 'failed', teamId: event.teamId, projectId: event.projectId, apiKeyId: event.apiKeyId, id: event.id, mode: event.mode, rows: event.rows, processed: event.processed, refundedRows: event.refundedRows })
  },
})
