import { log } from '@stacksjs/logging'
import { pruneWebhookDeliveries } from '@stacksjs/notifications'
import { Job } from '@stacksjs/queue'

/**
 * Daily, from app/Scheduler.ts (#86): prune outbound webhook deliveries older
 * than `config.notification.webhooks.retentionDays` (30 days) so the delivery
 * log table does not grow without bound.
 */
export default new Job({
  name: 'PruneWebhookDeliveriesJob',
  description: 'Delete outbound webhook delivery logs past their retention period',
  queue: 'default',
  tries: 3,
  timeout: 300,

  async handle() {
    const deleted = await pruneWebhookDeliveries()
    if (deleted > 0)
      log.info(`[job] PruneWebhookDeliveriesJob: deleted ${deleted} webhook deliver${deleted === 1 ? 'y' : 'ies'}`)
  },
})
