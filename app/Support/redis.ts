/**
 * Shared lazy Bun `RedisClient` for MapsHQ hot paths (metering, sessions,
 * enumeration detection) when `config.cache.driver === 'redis'`.
 *
 * Sharing one client avoids opening multiple TCP connections and duplicate
 * buffers across Bun processes on an 8 GiB box, while returning `null` when
 * the cache driver is memory (unit tests / local dev) so callers cleanly fall
 * back to `@stacksjs/cache`.
 */

import { RedisClient } from 'bun'
import { config } from '@stacksjs/config'

interface CacheConfig {
  driver?: string
  prefix?: string
  drivers?: { redis?: { url?: string, host?: string, port?: number, username?: string, password?: string, database?: number } }
}

export interface SharedRedis {
  client: RedisClient
  /** Key prefix matching `@stacksjs/cache` namespace + `mapshq:`. */
  prefix: string
}

/** The Redis URL the framework cache uses: `REDIS_URL`, else one built from its parts. */
export function cacheRedisUrl(cache: CacheConfig): string {
  const redis = cache.drivers?.redis ?? {}
  if (redis.url)
    return redis.url
  const auth = redis.password ? `${encodeURIComponent(redis.username ?? '')}:${encodeURIComponent(redis.password)}@` : ''
  return `redis://${auth}${redis.host || 'localhost'}:${redis.port || 6379}/${redis.database ?? 0}`
}

let shared: SharedRedis | undefined
let sharedUrl: string | undefined

/**
 * Returns the shared `RedisClient` when `config.cache.driver === 'redis'`,
 * or `null` otherwise. Re-initializes only if the configured Redis URL changes.
 */
export function getSharedRedis(): SharedRedis | null {
  const cacheCfg = config.cache as CacheConfig
  if (cacheCfg.driver !== 'redis')
    return null
  const url = cacheRedisUrl(cacheCfg)
  if (!shared || sharedUrl !== url) {
    shared = {
      client: new RedisClient(url),
      prefix: `${cacheCfg.prefix ?? ''}mapshq:`,
    }
    sharedUrl = url
  }
  return shared
}
