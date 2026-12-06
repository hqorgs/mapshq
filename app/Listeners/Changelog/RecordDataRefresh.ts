import { defineListener } from '@stacksjs/events'
import { log } from '@stacksjs/logging'
import { recordDataRefresh } from '../../Changelog/data-refresh'

/** `release:activated` → the release's data-refresh entry on the public changelog (#129). */
export default defineListener({
  listensTo: 'release:activated',
  async handle(event) {
    const refresh = await recordDataRefresh(event)
    if (refresh)
      log.info(`Changelog: data refresh ${refresh.release} recorded (${refresh.countries.filter(c => c.change !== 'unchanged').length} countries changed)`)
  },
})
