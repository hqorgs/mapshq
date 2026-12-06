import { defineListener } from '@stacksjs/events'
import { sendTeamWebhook } from '../../Webhooks/customer'

/** `usage:threshold_reached` → `usage.threshold_reached` (#86), once per meter, period and threshold. */
export default defineListener({
  listensTo: 'usage:threshold_reached',
  async handle(event) {
    await sendTeamWebhook(event.teamId, 'usage.threshold_reached', {
      meter: event.meter,
      period: event.period,
      threshold: event.threshold,
      used: event.used,
      limit: event.limit,
    }, `usage.threshold_reached:${event.meter}:${event.period}:${event.threshold}`)
  },
})
