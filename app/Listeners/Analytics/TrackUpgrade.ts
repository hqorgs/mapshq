import { defineListener } from '@stacksjs/events'
import { trackProductEvent, upgradeOf } from '../../Analytics/events'

/** `subscription:updated` → `upgrade_completed` (#103) when a higher paid plan came into force. */
export default defineListener({
  listensTo: 'subscription:updated',
  async handle(event) {
    const upgrade = upgradeOf(event)
    if (upgrade)
      await trackProductEvent('upgrade_completed', upgrade)
  },
})
