import type { CacheConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

/**
 * **Cache Configuration**
 *
 * This configuration defines all of your cache options. Stacks cache is
 * powered by ts-cache, providing high-performance caching with support
 * for memory and Redis drivers.
 */
export default {
  // Production uses Redis: rate-limit state (the `/v1` per-key budgets and the
  // per-address budget for refused keys, #74) and the login lockout count live
  // in the cache's store, and only a shared one holds them across processes.
  driver: String(env.CACHE_DRIVER || (env.APP_ENV === 'production' ? 'redis' : 'memory')) as 'memory' | 'redis' | 'singlestore' | 'sqlite',

  prefix: 'stacks:cache',
  maxKeys: 20000,

  drivers: {
    memory: {
      maxKeys: 20000,
      checkPeriod: 120,
      deleteOnExpire: true,
    },

    // The same variables as the Redis queue driver in config/queue.ts. A
    // REDIS_URL wins; otherwise the parts build one, and an empty value
    // counts as unset.
    redis: {
      url: String(env.REDIS_URL || ''),
      host: String(env.REDIS_HOST || 'localhost'),
      port: Number(env.REDIS_PORT || 6379),
      username: String(env.REDIS_USERNAME || ''),
      password: String(env.REDIS_PASSWORD || ''),
      database: Number(env.REDIS_DB || 0),
      tls: false,
    },
  },
} satisfies CacheConfig
