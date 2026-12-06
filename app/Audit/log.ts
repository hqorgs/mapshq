/**
 * Reading and pruning the team's audit log (#85). Entries are the framework's
 * `activities` rows with the team's `team_id`; the application only appends
 * them (no route updates or deletes one) and the retention job removes them
 * after `config.mapshq.privacy.retention.auditLogDays`.
 */

import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { HttpError } from '@stacksjs/error-handling'

export interface AuditEntry {
  id: number
  action: string
  description: string
  actor: { user_id: number | null, causer: string | null }
  target: { type: string | null, id: number | null }
  properties: Record<string, unknown> | null
  changes: Record<string, { from: unknown, to: unknown }> | null
  ip_address: string | null
  request_id: string | null
  created_at: string
}

export interface AuditFilters {
  actor?: unknown
  action?: unknown
  target?: unknown
  from?: unknown
  to?: unknown
  before?: unknown
  limit?: unknown
}

const ACTION = /^[a-z_]+(?:\.[a-z_]+)?(?:\.\*)?$/
const TARGET = /^([A-Z]\w{0,99})(?::(\d+))?$/

const present = (value: unknown): value is string | number => value !== undefined && value !== null && value !== ''

/** `YYYY-MM-DD HH:MM:SS` in UTC, the form `created_at` is stored in. */
function sqlUtc(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ')
}

function parseDate(value: unknown, name: string): Date {
  const date = new Date(String(value))
  if (Number.isNaN(date.getTime()))
    throw new HttpError(422, `${name} must be a date, like 2026-12-01 or 2026-12-01T09:30:00Z.`)
  return date
}

function positiveInt(value: unknown, name: string, max = Number.MAX_SAFE_INTEGER): number {
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < 1 || n > max)
    throw new HttpError(422, `${name} must be a whole number from 1 to ${max === Number.MAX_SAFE_INTEGER ? 'any' : max}.`)
  return n
}

function json(value: unknown): any {
  if (value === null || value === undefined || value === '')
    return null
  if (typeof value !== 'string')
    return value
  try {
    return JSON.parse(value)
  }
  catch {
    return null
  }
}

/**
 * A page of the team's log, newest first.
 *
 * - `actor`: a user id, or `system` for jobs and Stripe
 * - `action`: `api_key.rotated`, or `api_key.*` for every key action
 * - `target`: `ApiKey` or `ApiKey:42`
 * - `from` / `to`: dates, inclusive
 * - `before`: an entry id, for the next page (`next_before` of the last one)
 * - `limit`: 1 to 100, default 50
 */
export async function listAuditLog(teamId: number, filters: AuditFilters): Promise<{ data: AuditEntry[], next_before: number | null }> {
  const limit = present(filters.limit) ? positiveInt(filters.limit, 'limit', 100) : 50
  let query = db.selectFrom('activities')
    .select(['id', 'type', 'description', 'causer', 'user_id', 'subject_type', 'subject_id', 'properties', 'changes', 'ip_address', 'request_id', 'created_at'])
    .where('team_id', '=', teamId)

  if (present(filters.actor)) {
    query = String(filters.actor) === 'system'
      ? query.where('causer', '=', 'system')
      : query.where('user_id', '=', positiveInt(filters.actor, 'actor'))
  }
  if (present(filters.action)) {
    const action = String(filters.action)
    if (!ACTION.test(action))
      throw new HttpError(422, 'action must be like api_key.rotated, or api_key.* for every key action.')
    query = action.endsWith('.*')
      ? query.where('type', 'like', `${action.slice(0, -1)}%`)
      : query.where('type', '=', action)
  }
  if (present(filters.target)) {
    const match = TARGET.exec(String(filters.target))
    if (!match)
      throw new HttpError(422, 'target must be a type, like ApiKey, or a type and id, like ApiKey:42.')
    query = query.where('subject_type', '=', match[1]!)
    if (match[2])
      query = query.where('subject_id', '=', Number(match[2]))
  }
  if (present(filters.from))
    query = query.where('created_at', '>=', sqlUtc(parseDate(filters.from, 'from')))
  if (present(filters.to)) {
    const to = parseDate(filters.to, 'to')
    // A bare date means the whole of that day.
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(filters.to)))
      to.setUTCHours(23, 59, 59, 999)
    query = query.where('created_at', '<=', sqlUtc(to))
  }
  if (present(filters.before))
    query = query.where('id', '<', positiveInt(filters.before, 'before'))

  const rows = await query.orderBy('id', 'desc').limit(limit + 1).execute() as Array<Record<string, any>>
  const page = rows.slice(0, limit)
  return {
    data: page.map(row => ({
      id: Number(row.id),
      action: String(row.type),
      description: String(row.description ?? ''),
      actor: { user_id: row.user_id == null ? null : Number(row.user_id), causer: row.causer ?? null },
      target: { type: row.subject_type || null, id: row.subject_id == null ? null : Number(row.subject_id) },
      properties: json(row.properties),
      changes: json(row.changes),
      ip_address: row.ip_address ?? null,
      request_id: row.request_id ?? null,
      created_at: new Date(`${String(row.created_at).replace(' ', 'T')}Z`).toISOString(),
    })),
    next_before: rows.length > limit ? Number(page[page.length - 1]!.id) : null,
  }
}

/** Delete activity entries older than the retention period; returns how many. */
export async function pruneAuditLog(now = new Date()): Promise<number> {
  const days = Number(config.mapshq.privacy.retention.auditLogDays)
  const cutoff = sqlUtc(new Date(now.getTime() - days * 86_400_000))
  const result = await db.deleteFrom('activities').where('created_at', '<', cutoff).executeTakeFirst() as { numDeletedRows?: bigint | number } | undefined
  return Number(result?.numDeletedRows ?? 0)
}
