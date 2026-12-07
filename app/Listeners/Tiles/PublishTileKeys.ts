import { defineListener } from '@stacksjs/events'
import { queueTileKeyPublish } from '../../Tiles/keyStatus'

/**
 * A key was created, changed, rotated or revoked: publish the tiles Worker's
 * key store soon (#159, app/Tiles/keyStatus.ts), so a revoked key stops
 * loading tiles, and a new one starts, within a couple of minutes rather than
 * at the next scheduled run.
 */
export default defineListener({
  listensTo: ['key:created', 'key:updated', 'key:rotated', 'key:revoked'],
  async handle() {
    await queueTileKeyPublish()
  },
})
