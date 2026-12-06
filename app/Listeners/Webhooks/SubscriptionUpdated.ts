import { defineListener } from '@stacksjs/events'
import { sendTeamWebhook } from '../../Webhooks/customer'

/**
 * `subscription:updated` → `subscription.updated` (#86). Stripe sends a change
 * more than once; the same resulting state is one event.
 */
export default defineListener({
  listensTo: 'subscription:updated',
  async handle(event) {
    await sendTeamWebhook(event.teamId, 'subscription.updated', {
      plan: event.plan,
      status: event.status,
      previous_plan: event.previousPlan,
      previous_status: event.previousStatus,
      ends_at: event.endsAt,
    }, `subscription.updated:${event.subscription}:${event.previousPlan}>${event.plan}:${event.previousStatus}>${event.status}:${event.endsAt}`)
  },
})
