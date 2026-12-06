import { defineListener } from '@stacksjs/events'
import { sendTeamWebhook } from '../../Webhooks/customer'

/** `key:rotated` → `apikey.rotated` (#86). */
export default defineListener({
  listensTo: 'key:rotated',
  async handle(event) {
    await sendTeamWebhook(event.teamId, 'apikey.rotated', {
      project: event.project,
      key: event.previous,
      successor: event.current,
      previous_key_valid_until: event.oldKeyValidUntil,
    }, `apikey.rotated:${event.previous}:${event.current ?? ''}`)
  },
})
