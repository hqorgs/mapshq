import { defineListener } from '@stacksjs/events'
import { log } from '@stacksjs/logging'
import { queueEdgeKeyPublish } from '../../Edge/queue'
import { releaseCacheTag } from '../../Edge/request'

/**
 * `release:activated` → the API edge cache moves to the new release (#62, ADR 0011).
 *
 * The edge keys every answer by the release its key store names, so the
 * store is published at once with the new one: from then on the edge keeps
 * and serves only answers the new release gave. The previous release's
 * answers are purged by their cache tag, so they do not sit in Cloudflare's
 * cache until they expire. A purge that fails is logged and changes nothing
 * that matters: those answers are no longer looked up.
 */
export default defineListener({
  listensTo: 'release:activated',
  async handle(event) {
    await queueEdgeKeyPublish()
    if (!event.previous)
      return
    try {
      const { purgeCdn } = await import('@stacksjs/cloud')
      const result = await purgeCdn({ tags: [releaseCacheTag(event.previous)] })
      if (result.ok)
        log.info(`[edge] purged the edge cache of release ${event.previous}`)
      else
        log.warn(`[edge] purging the edge cache of release ${event.previous} did not complete (${result.provider}): ${result.results.map(r => r.error ?? (r.ok ? 'ok' : 'failed')).join('; ')}`)
    }
    catch (error) {
      log.warn(`[edge] purging the edge cache of release ${event.previous} failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  },
})
