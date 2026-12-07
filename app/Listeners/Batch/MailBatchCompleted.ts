import { defineListener } from '@stacksjs/events'
import { mailBatchEnded } from '../../Support/batch-mail'

/** `batch:completed` → an email to the person behind the job (#143), unless `notify.email` is off. */
export default defineListener({
  listensTo: 'batch:completed',
  async handle(event) {
    if (!event.notify.email)
      return
    await mailBatchEnded({ outcome: 'completed', teamId: event.teamId, projectId: event.projectId, apiKeyId: event.apiKeyId, id: event.id, mode: event.mode, rows: event.rows, processed: event.processed, matched: event.matched })
  },
})
