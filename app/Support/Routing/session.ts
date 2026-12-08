/**
 * Navigation session accounting (#180).
 *
 * A turn-by-turn trip opens a navigation session with a `session_token`
 * (billed once under the `navigation` meter -> `sessions` billing unit).
 * Subsequent reroutes carrying the same `session_token` within the idle
 * window do not incur additional directions charges.
 *
 * The state is one counter per team and token in the framework cache (Redis
 * in production), as suggest sessions keep theirs (app/Search/Session.ts), so
 * a reroute that reaches another API process, or arrives after a restart, is
 * still part of the trip and is not billed again. Each call increments the
 * counter atomically and refreshes its TTL, so the idle window slides and an
 * abandoned trip's counter expires on its own: the next call with that token
 * opens a new session.
 */

import { cache } from '@stacksjs/cache'
import { config } from '@stacksjs/config'
import { getSharedRedis } from '../redis'

export interface NavSessionDecision {
  billable: 'session' | 'none'
  rerouteCount: number
  sessionToken: string
}

/** The idle window in seconds: at least a minute, 30 minutes by default. */
export function navigationIdleSeconds(): number {
  return Math.max(60, Number(config.mapshq.routing.navigationSessionIdleSeconds || 1800))
}

/** The cache key of a team's navigation session. Teams never share one, even with the same token. */
export function navigationSessionKey(teamId: number, token: string): string {
  return `mapshq:nav:t${teamId}:${token}`
}

const TOUCH_LUA = `
local n = redis.call('INCR', KEYS[1])
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
return n
`

/** Record a directions/reroute call inside a navigation session (#180). */
export async function touchNavigationSession(teamId: number, token: string): Promise<NavSessionDecision> {
  const idle = navigationIdleSeconds()
  const k = navigationSessionKey(teamId, token)
  const redis = getSharedRedis()
  let n: number
  if (redis) {
    n = Number(await redis.client.send('EVAL', [TOUCH_LUA, '1', `${redis.prefix}${k}`, String(idle)]))
  }
  else {
    // Seed with the TTL first, so a failure after the increment cannot leave a key that never expires.
    await cache.add(k, 0, idle)
    n = await cache.increment(k)
    await cache.ttl(k, idle)
  }
  return n <= 1
    ? { billable: 'session', rerouteCount: 0, sessionToken: token }
    : { billable: 'none', rerouteCount: n - 1, sessionToken: token }
}
