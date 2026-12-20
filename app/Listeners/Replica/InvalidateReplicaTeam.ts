import { defineListener } from '@stacksjs/events'
import { notifyReplicas } from '../../Support/replicaCache'

/**
 * `subscription:updated` → the regional replicas (#99) forget the team's
 * entitlements and cached key checks at once, so a plan change, a cancelled
 * subscription or a failed payment holds there as it does on the primary,
 * not 60 seconds later. Nothing is sent without replicas.
 */
export default defineListener({
  listensTo: 'subscription:updated',
  async handle(event) {
    await notifyReplicas({ teamIds: [event.teamId] })
  },
})
