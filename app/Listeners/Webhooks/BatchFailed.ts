import { defineListener } from '@stacksjs/events'
import { sendTeamWebhook } from '../../Webhooks/customer'

/** `batch:failed` → `batch.failed` (#143), once per job. */
export default defineListener({
  listensTo: 'batch:failed',
  async handle(event) {
    await sendTeamWebhook(event.teamId, 'batch.failed', {
      id: event.id,
      status: 'failed',
      rows: event.rows,
      processed: event.processed,
      refunded_rows: event.refundedRows,
    }, `batch.failed:${event.id}`)
  },
})
