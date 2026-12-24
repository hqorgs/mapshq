import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { reconcileStripeSubscriptions } from '@stacksjs/payments'
import { Job } from '@stacksjs/queue'
import { registerBillingWebhooks } from '../Billing/webhooks'

/**
 * Daily, from app/Scheduler.ts (#78): compare every live subscription row with
 * Stripe and adopt subscriptions created in the last three days that have no
 * row, repairing whatever a webhook that never arrived left stale. Each
 * repaired team gets the same `subscription:updated` event a webhook gives.
 *
 * Until Stripe has a key nobody can subscribe, so there is nothing to compare:
 * the run says so and ends, instead of failing in BugHQ every day.
 */
export default new Job({
  name: 'ReconcileSubscriptionsJob',
  description: 'Repair subscription rows a missed Stripe webhook left stale',
  queue: 'default',
  tries: 1,
  timeout: 600,

  async handle() {
    if (!config.payment.stripe?.secretKey) {
      log.info('[job] ReconcileSubscriptionsJob: skipped, Stripe has no key here (STRIPE_SECRET_KEY)')
      return
    }
    registerBillingWebhooks()
    const result = await reconcileStripeSubscriptions()
    if (result.repaired.length > 0)
      log.warn(`[job] ReconcileSubscriptionsJob: repaired ${result.repaired.length} of ${result.checked} subscription(s): ${result.repaired.map(r => `${r.providerId}=${r.status}`).join(', ')}`)
    if (result.failed.length > 0)
      throw new Error(`ReconcileSubscriptionsJob: ${result.failed.length} subscription(s) could not be read from Stripe. First: ${result.failed[0]!.providerId}: ${result.failed[0]!.error}`)
  },
})
