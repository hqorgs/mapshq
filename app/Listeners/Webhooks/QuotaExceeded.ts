import { defineListener } from '@stacksjs/events'
import { sendTeamWebhook } from '../../Webhooks/customer'

/** `quota:exceeded` → `quota.exceeded` (#86), once per meter and period. */
export default defineListener({
  listensTo: 'quota:exceeded',
  async handle(event) {
    await sendTeamWebhook(event.teamId, 'quota.exceeded', {
      meter: event.meter,
      period: event.period,
      used: event.used,
      limit: event.limit,
      resets_at: event.resetAt,
    }, `quota.exceeded:${event.meter}:${event.period}`)
  },
})
