import { defineListener } from '@stacksjs/events'
import { sendTeamWebhook } from '../../Webhooks/customer'

/** `batch:completed` → `batch.completed` (#143), once per job. */
export default defineListener({
  listensTo: 'batch:completed',
  async handle(event) {
    await sendTeamWebhook(event.teamId, 'batch.completed', {
      id: event.id,
      status: 'completed',
      rows: event.rows,
      processed: event.processed,
      matched: event.matched,
      result_url: event.resultUrl,
    }, `batch.completed:${event.id}`)
  },
})
