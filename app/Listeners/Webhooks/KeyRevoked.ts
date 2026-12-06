import { defineListener } from '@stacksjs/events'
import { sendTeamWebhook } from '../../Webhooks/customer'

/** `key:revoked` → `apikey.revoked` (#86). */
export default defineListener({
  listensTo: 'key:revoked',
  async handle(event) {
    await sendTeamWebhook(event.teamId, 'apikey.revoked', {
      project: event.project,
      key: event.key,
      name: event.name,
      kind: event.kind,
    }, `apikey.revoked:${event.key}`)
  },
})
