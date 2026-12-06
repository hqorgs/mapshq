import { defineListener } from '@stacksjs/events'
import { sendTeamWebhook } from '../../Webhooks/customer'

/** `payment:failed` → `payment.failed` (#86), once per attempt. */
export default defineListener({
  listensTo: 'payment:failed',
  async handle(event) {
    await sendTeamWebhook(event.teamId, 'payment.failed', {
      attempt: event.attempt,
      next_attempt: event.nextAttempt,
    }, `payment.failed:${event.subscription}:${event.invoiceId ?? 'inv'}:${event.attempt}`)
  },
})
