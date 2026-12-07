/**
 * The `daily`, `project_id` and `key_id` parameters of a usage report (#83),
 * read the same way for `GET /v1/usage` and the dashboard's `GET /api/usage`
 * (#121): `project_id` and `key_id` are uuids of the team's own project or key
 * and narrow the daily series, so they need `daily=1`.
 */

import { listApiKeys } from '@stacksjs/auth'
import Project from '../Models/Project'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface UsageFilters {
  daily: boolean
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
  const scope = await readScopeFilters(teamId, get)
  if ((scope.filters.project_id || scope.filters.key_id) && !daily)
    throw new UsageFilterError(scope.filters.project_id ? 'project_id' : 'key_id', 'project_id and key_id narrow the daily series; add daily=1')
  return { daily, ...scope }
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
