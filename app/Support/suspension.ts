/**
 * Suspended teams (#74).
 *
 * A suspended team keeps its keys, projects and data, but every `/v1` request
 * made with any of its keys is refused with `team_suspended`, the reason as
 * the detail. Suspending one key is the framework's `suspendApiKey`
 * (`key_suspended`); this is the account-wide hold, for abuse (#67) and for
 * unpaid accounts past dunning (#78).
 *
 * The `/v1` hot path asks {@link teamSuspension} on every request, so the
 * answer is cached in process for `config.auth.apiKeys.cacheTtlSeconds`, the
 * same window a revoked key takes to reach every process. Suspending or
 * reinstating evicts the entry in this process at once, and on the regional
 * replicas through the primary's push (#99).
 */

import { config } from '@stacksjs/config'
import Team from '../Models/Team'
import { dbDate } from './dbValues'
import { notifyReplicas } from './replicaCache'
import { queueEdgeKeyPublish } from '../Edge/queue'
import { queueTileKeyPublish } from '../Tiles/keyStatus'

export interface TeamSuspension {
  since: Date
  reason: string
}

interface Cached {
  value: TeamSuspension | null
  until: number
}

const cache = new Map<number, Cached>()
const MAX_CACHED = 20_000

function ttlMs(): number {
  return (config.auth.apiKeys?.cacheTtlSeconds ?? 30) * 1000
}


/** Whether a team is suspended, and since when and why; null when it is not (or does not exist). */
export async function teamSuspension(teamId: number): Promise<TeamSuspension | null> {
  const now = Date.now()
  const hit = cache.get(teamId)
  if (hit && hit.until > now) {
    cache.delete(teamId)
    cache.set(teamId, hit)
    return hit.value
  }
  const team = await Team.find(teamId) as { suspended_at?: unknown, suspendedAt?: unknown, suspension_reason?: unknown, suspensionReason?: unknown } | undefined
  const since = dbDate(team?.suspended_at ?? team?.suspendedAt)
  const reason = String(team?.suspension_reason ?? team?.suspensionReason ?? '')
  const value = since ? { since, reason: reason || 'This account is suspended.' } : null
  cache.delete(teamId)
  if (cache.size >= MAX_CACHED)
    cache.delete(cache.keys().next().value!)
  cache.set(teamId, { value, until: Date.now() + ttlMs() })
  return value
}

/** Suspend a team. `reason` is shown to API callers, so write it for them. Returns false when there is no such team. */
export async function suspendTeam(teamId: number, reason: string): Promise<boolean> {
  const text = reason.trim()
  if (!text)
    throw new Error('A suspension needs a reason: API callers are shown it.')
  if (text.length > 255)
    throw new Error('A suspension reason is at most 255 characters.')
  if (!await Team.find(teamId))
    return false
  await Team.forceUpdate(teamId, { suspendedAt: new Date().toISOString(), suspensionReason: text })
  cache.delete(teamId)
  // Tiles and cached API answers are served at the edge, which learns of this only from its key stores (#159, #62);
  // the regional replicas (#99) from the primary's push.
  await Promise.all([queueTileKeyPublish(), queueEdgeKeyPublish(), notifyReplicas({ teamIds: [teamId] })])
  return true
}

/** Lift a team's suspension. Returns false when there is no such team. */
export async function reinstateTeam(teamId: number): Promise<boolean> {
  if (!await Team.find(teamId))
    return false
  await Team.forceUpdate(teamId, { suspendedAt: null, suspensionReason: null })
  cache.delete(teamId)
  await Promise.all([queueTileKeyPublish(), queueEdgeKeyPublish(), notifyReplicas({ teamIds: [teamId] })])
  return true
}

/** Forget one team's cached answer: a replica told by the primary that the team changed (#99). */
export function forgetTeamSuspension(teamId: number): void {
  cache.delete(teamId)
}

/** Forget every cached answer (tests, and a replica told to forget everything). */
export function clearTeamSuspensionCache(): void {
  cache.clear()
}
