import { defineListener } from '@stacksjs/events'
import { sendTeamWebhook } from '../../Webhooks/customer'

/** `key:rate_limited` → `apikey.rate_limited` (#86). */
export default defineListener({
  listensTo: 'key:rate_limited',
  async handle(event) {
    await sendTeamWebhook(event.teamId, 'apikey.rate_limited', {
      project: event.project,
      key: event.key,
      name: event.name,
      kind: event.kind,
      limit: event.limit,
      window_seconds: event.windowSeconds,
      retry_after: event.retryAfter,
    }, `apikey.rate_limited:${event.key}:${event.bucket}`)
  },
})
