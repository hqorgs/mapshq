/**
 * What happens when a key's window scores as enumeration (#67), in steps:
 *
 * - `flag` (score at `abuse.thresholds.flag`): recorded in `AbuseSignal` and
 *   the MapsHQ team alerted.
 * - `throttle` (at `abuse.thresholds.throttle`): also, the key's rate limit
 *   drops to `abuse.throttle.perSecond` for `abuse.throttle.minutes`. Ordinary
 *   use survives that; a harvest slows to a crawl.
 * - `suspend` (throttled for `abuse.suspendAfter` windows in a row): the key
 *   is suspended with the framework's `suspendApiKey` (`key_suspended`), the
 *   account owners are emailed and the team alerted. Staff reinstate it
 *   after review at /admin/abuse (app/Admin/abuse.ts), which also starts the
 *   key's run of throttled windows afresh.
 *
 * Internal keys (the `internal` scope: probes, load tests) are never scored.
 * One row per key and window means two processes running the scan act once.
 */

import type { AbuseAction } from '../Models/AbuseSignal'
import type { WindowCounts, WindowScore } from './enumeration'
import { suspendApiKey } from '@stacksjs/auth'
import { cache } from '@stacksjs/cache'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { configuredChatDriver, notify } from '@stacksjs/notifications'
import { isUniqueViolation } from '@stacksjs/orm'
import { teamRecipients } from '../Billing/notices'
import { INTERNAL_SCOPE } from '../Billing/meter'
import { abuseDetected, keySuspendedForAbuse } from '../Notifications/AbuseDetected'
import { projectTeamId } from '../Support/projects'
import { queueEdgeKeyPublish } from '../Edge/queue'
import { queueTileKeyPublish } from '../Tiles/keyStatus'
import { scoreWindow, windowCounts, windowStart } from './enumeration'

const throttleKey = (keyId: number): string => `abuse:throttled:${keyId}`

/** In-process answers to "is this key throttled", for the `/v1` hot path. */
const throttled = new Map<number, { value: boolean, until: number }>()
const THROTTLE_CHECK_TTL_MS = 30_000
const MAX_THROTTLED_CACHE = 10_000

/** Whether the key's rate limit is tightened. Read on every `/v1` request, so cached here for 30 seconds. */
export async function isKeyThrottled(keyId: number): Promise<boolean> {
  const now = Date.now()
  const hit = throttled.get(keyId)
  if (hit && hit.until > now) {
    throttled.delete(keyId)
    throttled.set(keyId, hit)
    return hit.value
  }
  const value = await cache.has(throttleKey(keyId))
  throttled.delete(keyId)
  throttled.set(keyId, { value, until: now + THROTTLE_CHECK_TTL_MS })
  if (throttled.size > MAX_THROTTLED_CACHE)
    throttled.delete(throttled.keys().next().value!)
  return value
}

export async function throttleKeyFor(keyId: number, minutes = config.mapshq.abuse.throttle.minutes): Promise<void> {
  await cache.set(throttleKey(keyId), 1, minutes * 60)
  throttled.delete(keyId)
}

export async function clearThrottle(keyId: number): Promise<void> {
  await cache.del(throttleKey(keyId))
  throttled.delete(keyId)
}

const reviewedKey = (keyId: number): string => `abuse:reviewed:${keyId}`

/**
 * Note that staff reviewed the key at `at` and let it run again (reinstated
 * or un-throttled it at /admin/abuse): windows that began before then no
 * longer count toward a suspension, so the run that led to the review does
 * not suspend the key again on its next busy window. Kept as long as a run
 * can reach back.
 */
export async function markReviewed(keyId: number, at: number = Date.now()): Promise<void> {
  const { windowMinutes, suspendAfter } = config.mapshq.abuse
  await cache.set(reviewedKey(keyId), at, (suspendAfter + 1) * windowMinutes * 60)
}

/** Forget a review, so every recent window counts again. */
export async function clearReview(keyId: number): Promise<void> {
  await cache.del(reviewedKey(keyId))
}

async function reviewedAt(keyId: number): Promise<number> {
  const value = Number(await cache.get(reviewedKey(keyId)))
  return Number.isFinite(value) ? value : 0
}

/** Whether the key is throttled right now, read past the in-process cache (the admin view, after a change). */
export async function isKeyThrottledNow(keyId: number): Promise<boolean> {
  return await cache.has(throttleKey(keyId))
}

interface KeyRow { id: number, name: string, scopes: string[], ownerType: string, ownerId: number, suspended: boolean }

async function keyRow(id: number): Promise<KeyRow | null> {
  const row = await db.selectFrom('api_keys').selectAll().where('id', '=', id).executeTakeFirst() as Record<string, unknown> | undefined
  if (!row)
    return null
  let scopes: string[] = []
  try {
    const raw = row.scopes
    scopes = Array.isArray(raw) ? raw.map(String) : JSON.parse(String(raw ?? '[]'))
  }
  catch {
    scopes = []
  }
  return {
    id: Number(row.id),
    name: String(row.name ?? ''),
    scopes,
    ownerType: String(row.owner_type ?? ''),
    ownerId: Number(row.owner_id),
    suspended: row.suspended_at !== null && row.suspended_at !== undefined && row.suspended_at !== '',
  }
}

/** The action a score earns, given how many windows in a row before it were throttled. */
export function actionFor(score: number, throttledBefore: number): AbuseAction | null {
  const { thresholds, suspendAfter } = config.mapshq.abuse
  if (score >= thresholds.throttle)
    return throttledBefore + 1 >= suspendAfter ? 'suspended' : 'throttled'
  if (score >= thresholds.flag)
    return 'flagged'
  return null
}

/** Windows in a row, ending just before `window` and begun since staff last reviewed the key, in which the key was throttled. */
async function throttledRun(keyId: number, window: number): Promise<number> {
  const size = config.mapshq.abuse.windowMinutes * 60_000
  const since = new Date(window - size * config.mapshq.abuse.suspendAfter).toISOString()
  const rows = await db.selectFrom('abuse_signals').select(['window_start', 'action'])
    .where('api_key_id', '=', keyId)
    .where('window_start', '>=', since)
    .where('window_start', '<', new Date(window).toISOString())
    .execute() as Array<{ window_start: string, action: string }>
  const parseUtcMs = (value: unknown): number => {
    if (value instanceof Date)
      return value.getTime()
    const s = String(value).trim()
    if (!s)
      return Number.NaN
    if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s))
      return Date.parse(s)
    return Date.parse(`${s.replace(' ', 'T')}Z`)
  }
  const reviewed = await reviewedAt(keyId)
  const throttledWindows = new Set(rows.filter(r => r.action === 'throttled' || r.action === 'suspended').map(r => parseUtcMs(r.window_start)).filter(start => start >= reviewed))
  let run = 0
  for (let w = window - size; throttledWindows.has(w); w -= size) run++
  return run
}

async function alertTeam(payload: ReturnType<typeof abuseDetected>): Promise<void> {
  const { alertEmail } = config.mapshq.abuse
  const chat = configuredChatDriver()
  const channels = [...(alertEmail ? ['email' as const] : []), ...(chat ? ['chat' as const] : [])]
  if (!channels.length) {
    log.warn(`[abuse] ${payload.subject} (no alert email or chat channel is configured)`)
    return
  }
  const results = await notify({ ...(alertEmail ? { email: alertEmail } : {}) }, payload, channels, { ignorePreferences: true })
  if (!results.some(r => r.success))
    log.warn(`[abuse] the alert "${payload.subject}" was not delivered`)
}

export interface ScanResult {
  keyId: number
  score: WindowScore
  counts: WindowCounts
  action: AbuseAction | null
  /** False when another process already recorded this window, or the key was skipped. */
  acted: boolean
  skipped?: 'internal' | 'unknown' | 'quiet' | 'suspended'
}

/** Score one key's window and act on it. */
export async function scanKey(keyId: number, window: number): Promise<ScanResult> {
  const counts = await windowCounts(keyId, window)
  const score = scoreWindow(counts)
  const base = { keyId, score, counts, action: null, acted: false }
  if (counts.requests < config.mapshq.abuse.minRequests)
    return { ...base, skipped: 'quiet' }
  const key = await keyRow(keyId)
  if (!key)
    return { ...base, skipped: 'unknown' }
  if (key.scopes.includes(INTERNAL_SCOPE))
    return { ...base, skipped: 'internal' }
  if (key.suspended)
    return { ...base, skipped: 'suspended' }

  const action = actionFor(score.score, score.score >= config.mapshq.abuse.thresholds.throttle ? await throttledRun(keyId, window) : 0)
  if (!action)
    return { ...base }
  const teamId = key.ownerType === 'Project' ? await projectTeamId(key.ownerId) : null
  const windowDate = new Date(window)
  try {
    const stamp = new Date().toISOString()
    await db.insertInto('abuse_signals').values({
      api_key_id: keyId,
      team_id: teamId ?? 0,
      window_start: windowDate.toISOString(),
      requests: counts.requests,
      score: score.score,
      breakdown: JSON.stringify({ signals: score.signals, counts }),
      action,
      created_at: stamp,
      updated_at: stamp,
    } as never).execute()
  }
  catch (error) {
    if (isUniqueViolation(error))
      return { ...base, action }
    throw error
  }

  if (action === 'throttled' || action === 'suspended')
    await throttleKeyFor(keyId)
  if (action === 'suspended') {
    await suspendApiKey(keyId)
    await Promise.all([queueTileKeyPublish(), queueEdgeKeyPublish()])
  }

  const abuseCase = { action, keyId, keyName: key.name, teamId: teamId ?? 0, windowStart: windowDate, requests: counts.requests, score: score.score, signals: score.signals }
  log.warn(`[abuse] key ${keyId} ${action}: score ${score.score} over ${counts.requests} requests from ${windowDate.toISOString()}`)
  await alertTeam(abuseDetected(abuseCase))
  if (action === 'suspended' && teamId) {
    for (const owner of await teamRecipients(teamId, ['owner'])) {
      const results = await notify({ userId: owner.userId, email: owner.email }, keySuspendedForAbuse(abuseCase), ['email'], { ignorePreferences: true })
      if (!results.some(r => r.success))
        log.warn(`[abuse] the suspension email to user ${owner.userId} was not sent`)
    }
  }
  return { ...base, action, acted: true }
}

/** Keys that made `/v1` requests today, from the metering table (#75). */
async function activeKeys(day: string): Promise<number[]> {
  const rows = await db.selectFrom('usage_daily').select('api_key_id').where('day', '=', day).groupBy('api_key_id').execute() as Array<{ api_key_id: number }>
  return rows.map(r => Number(r.api_key_id))
}

/**
 * Score every active key's last completed window. Usage is flushed to the
 * metering table every few seconds, so a key that started this window is
 * listed by the time it is scored.
 */
export async function scanWindow(at = Date.now()): Promise<ScanResult[]> {
  const size = config.mapshq.abuse.windowMinutes * 60_000
  const window = windowStart(at) - size
  const days = new Set([new Date(window).toISOString().slice(0, 10), new Date(window + size).toISOString().slice(0, 10)])
  const keys = new Set<number>()
  for (const day of days) for (const id of await activeKeys(day)) keys.add(id)
  const results: ScanResult[] = []
  for (const id of keys) results.push(await scanKey(id, window))
  return results
}
