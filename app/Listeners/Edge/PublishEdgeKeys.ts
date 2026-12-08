import { defineListener } from '@stacksjs/events'
import { queueEdgeKeyPublish } from '../../Edge/queue'

/**
 * A key or a plan changed: publish the API edge Worker's key store soon (#62,
 * app/Edge/keyStore.ts), so the edge stops answering for a revoked key, starts
 * for a new one, and keys a plan's points of interest (#145) correctly, within
 * a couple of minutes rather than at the next scheduled run.
 */
export default defineListener({
  listensTo: ['key:created', 'key:updated', 'key:rotated', 'key:revoked', 'subscription:updated'],
  async handle() {
    await queueEdgeKeyPublish()
  },
})
