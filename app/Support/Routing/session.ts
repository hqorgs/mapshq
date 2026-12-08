/**
 * Navigation session accounting (#180).
 *
 * A turn-by-turn trip opens a navigation session with a `session_token`
 * (billed once under the `navigation` meter -> `sessions` billing unit).
 * Subsequent reroutes carrying the same `session_token` within the active
 * idle window do not incur additional directions charges.
 */

import { config } from '@stacksjs/config'

interface NavSessionEntry {
  teamId: number
  startedAt: number
  lastSeenAt: number
  reroutes: number
}

const sessions = new Map<string, NavSessionEntry>()

function idleMs(): number {
  return Math.max(60, Number(config.mapshq.routing.navigationSessionIdleSeconds || 1800)) * 1000
}

export interface NavSessionDecision {
  billable: 'session' | 'none'
  rerouteCount: number
  sessionToken: string
}

/** Record a directions/reroute call inside a navigation session (#180). */
export function touchNavigationSession(teamId: number, token: string, now = Date.now()): NavSessionDecision {
  const key = `${teamId}:${token}`
  const existing = sessions.get(key)
  if (existing && now - existing.lastSeenAt <= idleMs()) {
    existing.lastSeenAt = now
    existing.reroutes += 1
    return { billable: 'none', rerouteCount: existing.reroutes, sessionToken: token }
  }
  sessions.set(key, { teamId, startedAt: now, lastSeenAt: now, reroutes: 0 })
  return { billable: 'session', rerouteCount: 0, sessionToken: token }
}

/** Clear all active navigation sessions (for tests). */
export function resetNavigationSessions(): void {
  sessions.clear()
}
