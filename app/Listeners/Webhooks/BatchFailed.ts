import { defineListener } from '@stacksjs/events'
import { recordBatchWebhook } from '../../Search/batch'
import { sendTeamWebhook } from '../../Webhooks/customer'

/** `batch:failed` → `batch.failed` (#143), once per job. */
export default defineListener({
  listensTo: 'batch:failed',
  async handle(event) {
    // The job was told not to (#143): `notify.webhook` on submit, or its project's default.
    if (!event.notify.webhook)
      return
    const deliveries = await sendTeamWebhook(event.teamId, 'batch.failed', {
      id: event.id,
      mode: event.mode,
      status: 'failed',
      rows: event.rows,
      processed: event.processed,
      refunded_rows: event.refundedRows,
      created_at: event.createdAt,
      finished_at: event.finishedAt,
    }, `batch.failed:${event.id}`)
    await recordBatchWebhook(event.id, deliveries)
  },
})
