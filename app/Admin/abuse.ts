/**
 * Abuse review in the admin area (#127, after #67).
 *
 * The enumeration detector (app/Security/abuse.ts) flags, throttles and
 * finally suspends keys on its own; a person decides whether it was right.
 * This is where they do, without database access:
 *
 * - `abuseQueue`: the keys suspended now, each with the window that led to
 *   it, recent scored windows across every account, and recent decisions.
 * - `reinstateKey`: lift a suspension the review found mistaken. The key's
 *   throttle goes too, the account owners are emailed, and the detector
 *   counts the key's throttled windows afresh from now.
 * - `liftThrottle`: end a throttle early, with the same fresh start.
 *
 * Each needs a reason and files a `support.*` audit entry on the account, so
 * it shows on the account page beside the flags. Nothing here returns a key's
 * value, hash or prefix: keys are named by their uuid, name and hint.
 */

import { unsuspendApiKey } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { HttpError } from '@stacksjs/error-handling'
import { log } from '@stacksjs/logging'
import { notify } from '@stacksjs/notifications'
import type { ActivityRow, SupportEntry } from './activity'
import type { Staff } from './support'
import { teamRecipients } from '../Billing/notices'
import { abuseReasons, keyReinstated } from '../Notifications/AbuseDetected'
import { clearThrottle, isKeyThrottledNow, markReviewed } from '../Security/abuse'
import { json, supportEntries } from './activity'
import { queueEdgeKeyPublish } from '../Edge/queue'
import { queueTileKeyPublish } from '../Tiles/keyStatus'
import { dbTime } from '../Support/dbValues'
import { recordSupport, requireReason } from './support'

export interface AbuseKeyRef {
  /** The key's uuid, the only id the admin area uses for a key. */
  id: string | null
  name: string
  hint: string
  kind: string
  project: { id: string | null, name: string } | null
  team: { id: number, name: string } | null
  suspended: boolean
  revoked: boolean
  throttled: boolean
}

export interface AbuseWindow {
  id: number
  windowStart: string | null
  requests: number
  score: number
  action: string
  /** Each signal's value before weighting. */
  signals: Record<string, number>
  /** The signals that drove the score, strongest first, in words. */
  reasons: string[]
  recordedAt: string | null
}

export interface ScoredWindow extends AbuseWindow {
  key: AbuseKeyRef | null
}

export interface SuspendedKey extends AbuseKeyRef {
  suspendedAt: string | null
  /** The detector's window that led to the suspension; null when it was suspended some other way. */
  latest: AbuseWindow | null
}

export interface AbuseQueue {
  suspended: SuspendedKey[]
  windows: ScoredWindow[]
  decisions: SupportEntry[]
}

interface KeyRow { id: number, uuid: string | null, name: string, hint: string, kind: string, owner_id: number | string, suspended_at: unknown, revoked_at: unknown }
interface SignalRow { id: number, api_key_id: number, team_id: number, window_start: unknown, requests: number, score: number, breakdown: unknown, action: string, created_at: unknown }

const KEY_COLUMNS = ['id', 'uuid', 'name', 'hint', 'kind', 'owner_id', 'suspended_at', 'revoked_at'] as const
const set = (value: unknown): boolean => value !== null && value !== undefined && value !== ''

function windowView(row: SignalRow): AbuseWindow {
  const signals = json<{ signals?: Record<string, number> }>(row.breakdown, {}).signals ?? {}
  return {
    id: Number(row.id),
    windowStart: dbTime(row.window_start),
    requests: Number(row.requests),
    score: Number(row.score),
    action: String(row.action),
    signals,
    reasons: abuseReasons(signals),
    recordedAt: dbTime(row.created_at),
  }
}

/** Keys with their project, team and throttle state, by key id. */
async function keyRefs(rows: KeyRow[]): Promise<Map<number, AbuseKeyRef>> {
  if (rows.length === 0)
    return new Map()
  const projects = await db.selectFrom('projects').select(['id', 'uuid', 'name', 'team_id']).where('id', 'in', [...new Set(rows.map(r => Number(r.owner_id)))]).execute() as Array<{ id: number, uuid: string | null, name: string, team_id: number }>
  const byProject = new Map(projects.map(p => [Number(p.id), p]))
  const teamIds = [...new Set(projects.map(p => Number(p.team_id)))]
  const teams = teamIds.length ? await db.selectFrom('teams').select(['id', 'name']).where('id', 'in', teamIds).execute() as Array<{ id: number, name: string }> : []
  const teamName = new Map(teams.map(t => [Number(t.id), t.name]))
  const throttled = await Promise.all(rows.map(r => isKeyThrottledNow(Number(r.id))))
  return new Map(rows.map((r, i) => {
    const project = byProject.get(Number(r.owner_id))
    const teamId = project ? Number(project.team_id) : null
    return [Number(r.id), {
      id: r.uuid,
      name: r.name,
      hint: r.hint,
      kind: r.kind,
      project: project ? { id: project.uuid, name: project.name } : null,
      team: teamId !== null ? { id: teamId, name: teamName.get(teamId) ?? `Team ${teamId}` } : null,
      suspended: set(r.suspended_at),
      revoked: set(r.revoked_at),
      throttled: throttled[i]!,
    } satisfies AbuseKeyRef]
  }))
}

/** What staff review: suspended keys first, then recent scored windows, then recent decisions. */
export async function abuseQueue(limit = 50): Promise<AbuseQueue> {
  const suspendedQuery = async (): Promise<KeyRow[]> => await db.selectFrom('api_keys').select([...KEY_COLUMNS]).where('owner_type', '=', 'Project').whereNotNull('suspended_at').whereNull('revoked_at').orderBy('suspended_at', 'desc').execute() as unknown as KeyRow[]
  const signalQuery = async (): Promise<SignalRow[]> => await db.selectFrom('abuse_signals').selectAll().orderBy('id', 'desc').limit(limit).execute() as unknown as SignalRow[]
  const decisionQuery = async (): Promise<ActivityRow[]> => await db.selectFrom('activities')
    .select(['id', 'type', 'description', 'user_id', 'properties', 'created_at'])
    .where('type', 'in', ['support.key_reinstated', 'support.throttle_lifted'])
    .orderBy('id', 'desc')
    .limit(limit)
    .execute() as unknown as ActivityRow[]
  const [suspendedRows, signalRows, decisionRows] = await Promise.all([suspendedQuery(), signalQuery(), decisionQuery()])

  const suspendedIds = suspendedRows.map(r => Number(r.id))
  const latestRows = suspendedIds.length
    ? await db.selectFrom('abuse_signals').selectAll().where('api_key_id', 'in', suspendedIds).orderBy('id', 'desc').execute() as SignalRow[]
    : []
  const latest = new Map<number, SignalRow>()
  for (const row of latestRows) {
    if (!latest.has(Number(row.api_key_id)))
      latest.set(Number(row.api_key_id), row)
  }

  const known = new Set(suspendedIds)
  const missing = [...new Set(signalRows.map(r => Number(r.api_key_id)))].filter(id => !known.has(id))
  const otherRows = missing.length ? await db.selectFrom('api_keys').select([...KEY_COLUMNS]).where('owner_type', '=', 'Project').where('id', 'in', missing).execute() as KeyRow[] : []
  const refs = await keyRefs([...suspendedRows, ...otherRows])

  return {
    suspended: suspendedRows.map((r) => {
      const signal = latest.get(Number(r.id))
      return { ...refs.get(Number(r.id))!, suspendedAt: dbTime(r.suspended_at), latest: signal ? windowView(signal) : null }
    }),
    windows: signalRows.map(r => ({ ...windowView(r), key: refs.get(Number(r.api_key_id)) ?? null })),
    decisions: await supportEntries(decisionRows),
  }
}

/** A customer key named by its uuid, with its team, or 404. */
async function customerKey(keyUuid: string): Promise<{ row: KeyRow, ref: AbuseKeyRef, team: { id: number, name: string } }> {
  const row = keyUuid
    ? await db.selectFrom('api_keys').select([...KEY_COLUMNS]).where('uuid', '=', keyUuid).where('owner_type', '=', 'Project').executeTakeFirst() as KeyRow | undefined
    : undefined
  const ref = row ? (await keyRefs([row])).get(Number(row.id)) : undefined
  if (!row || !ref?.team)
    throw new HttpError(404, 'No such key.')
  return { row, ref, team: ref.team }
}

/** Lift a suspension the review found mistaken, and tell the account owners. */
export async function reinstateKey(staff: Staff, keyUuid: string, rawReason: unknown): Promise<void> {
  const reason = requireReason(rawReason)
  const { row, ref, team } = await customerKey(keyUuid)
  if (ref.revoked)
    throw new HttpError(409, 'This key is revoked; there is nothing to reinstate.')
  if (!ref.suspended)
    throw new HttpError(409, 'This key is not suspended.')

  const id = Number(row.id)
  await unsuspendApiKey(id)
  await Promise.all([queueTileKeyPublish(), queueEdgeKeyPublish()])
  await clearThrottle(id)
  await markReviewed(id)
  await recordSupport(staff, 'key_reinstated', team.id, `Reinstated the key ${ref.name} (${ref.hint}) after abuse review`, reason, { key: ref.id })

  for (const owner of await teamRecipients(team.id, ['owner'])) {
    const results = await notify({ userId: owner.userId, email: owner.email }, keyReinstated(ref.name), ['email'], { ignorePreferences: true })
    if (!results.some(r => r.success))
      log.warn(`[abuse] the reinstatement email to user ${owner.userId} was not sent`)
  }
}

/** End a key's throttle before it runs out. */
export async function liftThrottle(staff: Staff, keyUuid: string, rawReason: unknown): Promise<void> {
  const reason = requireReason(rawReason)
  const { row, ref, team } = await customerKey(keyUuid)
  if (!ref.throttled)
    throw new HttpError(409, 'This key is not throttled.')

  const id = Number(row.id)
  await clearThrottle(id)
  await markReviewed(id)
  await recordSupport(staff, 'throttle_lifted', team.id, `Lifted the abuse throttle on the key ${ref.name} (${ref.hint})`, reason, { key: ref.id })
}
