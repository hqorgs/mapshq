/**
 * The `daily`, `project_id`, `key_id` and `period` parameters of a usage
 * report (#83), read the same way for `GET /v1/usage` and the dashboard's
 * `GET /api/usage` (#121): `project_id` and `key_id` are uuids of the team's
 * own project or key and narrow the daily series, so they need `daily=1`;
 * `period=previous` reports the month before this one. `from` and `to` give the
 * daily series its own range of days instead of the period's (#133).
 *
 * `from`/`to` are read the same way by the dashboard's range reports (#121).
 */

import { listApiKeys } from '@stacksjs/auth'
import Project from '../Models/Project'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface UsageFilters {
  daily: boolean
  /** Set for `period=previous`: a moment inside the period to report. Absent for this one. */
  now?: Date
  /** The days the daily series covers, when not the period's. */
  range?: { from: string, to: string }
  projectId?: number
  keyId?: number
  filters: { project_id?: string, key_id?: string }
}

export class UsageFilterError extends Error {
  constructor(readonly param: 'daily' | 'project_id' | 'key_id' | 'from' | 'to' | 'endpoint' | 'period', message: string) {
    super(message)
    this.name = 'UsageFilterError'
  }
}

/** Parse the parameters for `teamId`; throws {@link UsageFilterError} naming the bad one. */
export async function readUsageFilters(teamId: number, get: (name: string) => string): Promise<UsageFilters> {
  const dailyParam = get('daily')
  if (dailyParam && !['0', '1', 'true', 'false'].includes(dailyParam))
    throw new UsageFilterError('daily', 'daily must be 1 or 0')
  const daily = dailyParam === '1' || dailyParam === 'true'
  const period = get('period')
  if (period && period !== 'current' && period !== 'previous')
    throw new UsageFilterError('period', 'period must be current or previous')
  const ranged = Boolean(get('from') || get('to'))
  if (ranged && !daily)
    throw new UsageFilterError(get('from') ? 'from' : 'to', 'from and to set the days of the daily series; add daily=1')
  if (ranged && period)
    throw new UsageFilterError('period', 'give either period, or from and to')
  const scope = await readScopeFilters(teamId, get)
  if ((scope.filters.project_id || scope.filters.key_id) && !daily)
    throw new UsageFilterError(scope.filters.project_id ? 'project_id' : 'key_id', 'project_id and key_id narrow the daily series; add daily=1')
  return { daily, ...(period === 'previous' ? { now: previousPeriodMoment() } : {}), ...(ranged ? { range: readDayRange(get) } : {}), ...scope }
}

/** The last millisecond of the month before this one, UTC: the moment `period=previous` is reported at. */
export function previousPeriodMoment(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 1)
}

/** The longest range a range report reads: a quarter. */
export const MAX_RANGE_DAYS = 92
const DAY = /^\d{4}-\d{2}-\d{2}$/

function validDay(value: string): boolean {
  return DAY.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
}

/**
 * `from` and `to`: UTC days, inclusive, at most {@link MAX_RANGE_DAYS} apart,
 * both defaulting to this month so far.
 */
export function readDayRange(get: (name: string) => string, now = new Date()): { from: string, to: string } {
  const today = now.toISOString().slice(0, 10)
  const from = get('from') || `${today.slice(0, 7)}-01`
  const to = get('to') || today
  if (!validDay(from))
    throw new UsageFilterError('from', 'from must be a day, YYYY-MM-DD')
  if (!validDay(to))
    throw new UsageFilterError('to', 'to must be a day, YYYY-MM-DD')
  if (from > to)
    throw new UsageFilterError('from', 'from must not be after to')
  if ((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1 > MAX_RANGE_DAYS)
    throw new UsageFilterError('to', `a range is at most ${MAX_RANGE_DAYS} days`)
  return { from, to }
}

/**
 * `project_id` and `key_id`: uuids of the team's own project or key, read as
 * their ids. Shared by the usage report and the request stats (#121).
 */
export async function readScopeFilters(teamId: number, get: (name: string) => string): Promise<Omit<UsageFilters, 'daily'>> {
  const project = get('project_id')
  const key = get('key_id')
  let projectId: number | undefined
  let keyId: number | undefined
  if (project) {
    const found = UUID.test(project) ? await Project.where('uuid', project).first() : undefined
    if (!found || Number(found.team_id) !== teamId)
      throw new UsageFilterError('project_id', 'project_id must be the id of a project in this team')
    projectId = Number(found.id)
  }
  if (key) {
    let found: number | undefined
    if (UUID.test(key)) {
      const projects = await Project.where('team_id', teamId).get()
      for (const each of projects) {
        found = (await listApiKeys({ type: 'Project', id: Number(each.id) })).find(k => k.uuid === key)?.id
        if (found !== undefined)
          break
      }
    }
    if (found === undefined)
      throw new UsageFilterError('key_id', 'key_id must be the id of an API key in this team')
    keyId = found
  }
  return { projectId, keyId, filters: { ...(project ? { project_id: project } : {}), ...(key ? { key_id: key } : {}) } }
}
