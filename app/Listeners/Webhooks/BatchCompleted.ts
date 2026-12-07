import { defineListener } from '@stacksjs/events'
import { recordBatchWebhook } from '../../Search/batch'
import { sendTeamWebhook } from '../../Webhooks/customer'

/** `batch:completed` → `batch.completed` (#143), once per job. */
export default defineListener({
  listensTo: 'batch:completed',
  async handle(event) {
    // The job was told not to (#143): `notify.webhook` on submit, or its project's default.
    if (!event.notify.webhook)
      return
    const deliveries = await sendTeamWebhook(event.teamId, 'batch.completed', {
      id: event.id,
      mode: event.mode,
      status: 'completed',
      rows: event.rows,
      processed: event.processed,
      matched: event.matched,
      result_url: event.resultUrl,
      result_expires_at: event.expiresAt,
      created_at: event.createdAt,
      finished_at: event.finishedAt,
    }, `batch.completed:${event.id}`)
    await recordBatchWebhook(event.id, deliveries)
  },
})
