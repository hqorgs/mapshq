/**
 * Reading and pruning the team's audit log (#85). Entries are the framework's
 * `activities` rows with the team's `team_id`; the application only appends
 * them (no route updates or deletes one) and the retention job removes them
 * after `config.mapshq.privacy.retention.auditLogDays`.
 */

import { config } from '@stacksjs/config'
import { db, sqlDateTime } from '@stacksjs/database'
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

function toIsoUtc(value: unknown): string {
  if (value instanceof Date)
    return value.toISOString()
  const raw = String(value ?? '').trim()
  if (!raw)
    return new Date(0).toISOString()
  const normalized = /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`
  const parsed = new Date(normalized)
  return Number.isNaN(parsed.getTime()) ? new Date(0).toISOString() : parsed.toISOString()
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
    query = query.where('created_at', '>=', sqlDateTime(parseDate(filters.from, 'from')))
  if (present(filters.to)) {
    const to = parseDate(filters.to, 'to')
    // A bare date means the whole of that day.
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(filters.to)))
      to.setUTCHours(23, 59, 59, 999)
    query = query.where('created_at', '<=', sqlDateTime(to))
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
      created_at: toIsoUtc(row.created_at),
    })),
    next_before: rows.length > limit ? Number(page[page.length - 1]!.id) : null,
  }
}

/** Delete activity entries older than the retention period in batches; returns how many. */
/** The most entries one export holds; narrow the filters for more. */
export const AUDIT_EXPORT_MAX_ROWS = 50_000

/** A CSV field: quoted when it holds a comma, quote or line break, and never read as a formula. */
function csvField(value: unknown): string {
  let text = value === null || value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value)
  // A spreadsheet runs a cell that starts with these as a formula.
  if (/^[=+\-@\t\r]/.test(text))
    text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * Every entry matching `filters` (the same ones as {@link listAuditLog},
 * without paging), newest first, as CSV with the actor's name and email.
 * Refused with 422 past {@link AUDIT_EXPORT_MAX_ROWS}, rather than cut short.
 */
export async function exportAuditLog(teamId: number, filters: Omit<AuditFilters, 'before' | 'limit'>): Promise<{ csv: string, rows: number }> {
  const entries: AuditEntry[] = []
  let before: number | null = null
  do {
    const page = await listAuditLog(teamId, { ...filters, before: before ?? undefined, limit: 100 })
    entries.push(...page.data)
    if (entries.length > AUDIT_EXPORT_MAX_ROWS)
      throw new HttpError(422, `The export would hold more than ${AUDIT_EXPORT_MAX_ROWS.toLocaleString('en-US')} entries. Narrow it by date, actor or action.`)
    before = page.next_before
  } while (before !== null)

  const userIds = [...new Set(entries.map(entry => entry.actor.user_id).filter((id): id is number => id !== null))]
  const users = userIds.length === 0
    ? []
    : await db.selectFrom('users').select(['id', 'name', 'email']).where('id', 'in', userIds).execute() as Array<{ id: number, name: string | null, email: string | null }>
  const byId = new Map(users.map(user => [Number(user.id), user]))

  const header = ['id', 'created_at', 'action', 'description', 'actor_id', 'actor_name', 'actor_email', 'causer', 'target_type', 'target_id', 'changes', 'properties', 'ip_address', 'request_id']
  const lines = [header.join(',')]
  for (const entry of entries) {
    const user = entry.actor.user_id === null ? undefined : byId.get(entry.actor.user_id)
    lines.push([
      entry.id,
      entry.created_at,
      entry.action,
      entry.description,
      entry.actor.user_id,
      user?.name ?? null,
      user?.email ?? null,
      entry.actor.causer,
      entry.target.type,
      entry.target.id,
      entry.changes,
      entry.properties,
      entry.ip_address,
      entry.request_id,
    ].map(csvField).join(','))
  }
  return { csv: `${lines.join('\r\n')}\r\n`, rows: entries.length }
}

/** Everyone who appears in the team's log, for the actor filter: members past and present. */
export async function auditActors(teamId: number): Promise<Array<{ id: number, name: string, email: string | null }>> {
  const rows = await db.selectFrom('activities')
    .innerJoin('users', 'users.id', '=', 'activities.user_id')
    .select(['users.id as id', 'users.name as name', 'users.email as email'])
    .where('activities.team_id', '=', teamId)
    .distinct()
    .execute() as Array<{ id: number, name: string | null, email: string | null }>
  return rows
    .map(row => ({ id: Number(row.id), name: String(row.name ?? row.email ?? `User ${row.id}`), email: row.email ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export async function pruneAuditLog(now = new Date(), batchSize = 5_000): Promise<number> {
  const days = Number(config.mapshq.privacy.retention.auditLogDays)
  const cutoff = sqlDateTime(new Date(now.getTime() - days * 86_400_000))
  let total = 0
  while (true) {
    const rows = await db.selectFrom('activities')
      .select(['id'])
      .where('created_at', '<', cutoff)
      .orderBy('id', 'asc')
      .limit(batchSize)
      .execute() as Array<{ id: number | string }>
    if (rows.length === 0)
      break
    const ids = rows.map(r => Number(r.id))
    const result = await db.deleteFrom('activities').where('id', 'in', ids).executeTakeFirst() as { numDeletedRows?: bigint | number } | undefined
    total += Number(result?.numDeletedRows ?? ids.length)
    if (rows.length < batchSize)
      break
  }
  return total
}
