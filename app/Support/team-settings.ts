/**
 * A team's own settings (#125): which project the dashboard opens on, and
 * whether its owners and billing members get the early usage warning (#81).
 * Reads are for every member; writes are owners' and admins', checked by the
 * route (`members.manage`), and each change goes in the audit log.
 */

import { db } from '@stacksjs/database'
import { HttpError } from '@stacksjs/error-handling'
import { logActivity } from '@stacksjs/orm'

export interface TeamSettings {
  id: number
  name: string
  default_project: string | null
  usage_warnings: boolean
  require_two_factor: boolean
  projects: Array<{ uuid: string, name: string }>
}

/** SQLite answers 0 or 1, Postgres a boolean; unset means `fallback`. */
function flag(value: unknown, fallback: boolean): boolean {
  if (value === null || value === undefined)
    return fallback
  return value === true || Number(value) === 1
}

async function activeProjects(teamId: number): Promise<Array<{ id: number, uuid: string, name: string }>> {
  return await db.selectFrom('projects').select(['id', 'uuid', 'name'])
    .where('team_id', '=', teamId)
    .where('archived_at', 'is', null)
    .orderBy('name')
    .execute() as Array<{ id: number, uuid: string, name: string }>
}

export async function teamSettings(teamId: number): Promise<TeamSettings | null> {
  const team = await db.selectFrom('teams').select(['id', 'name', 'default_project_id', 'usage_warnings', 'require_two_factor'])
    .where('id', '=', teamId)
    .executeTakeFirst() as { id: number, name: string, default_project_id: number | null, usage_warnings: unknown, require_two_factor: unknown } | undefined
  if (!team)
    return null
  const projects = await activeProjects(teamId)
  const current = projects.find(project => Number(project.id) === Number(team.default_project_id))
  return {
    id: Number(team.id),
    name: String(team.name),
    default_project: current?.uuid ?? null,
    usage_warnings: flag(team.usage_warnings, true),
    require_two_factor: flag(team.require_two_factor, false),
    projects: projects.map(project => ({ uuid: String(project.uuid), name: String(project.name) })),
  }
}

/** Apply `{ default_project?, usage_warnings? }`; 422 for anything else wrong. */
export async function updateTeamSettings(teamId: number, input: Record<string, unknown>): Promise<TeamSettings> {
  const before = await teamSettings(teamId)
  if (!before)
    throw new HttpError(403, 'You must belong to a team.')

  const set: Record<string, unknown> = {}
  const changes: Record<string, { from: unknown, to: unknown }> = {}

  if ('default_project' in input) {
    const value = input.default_project
    if (value !== null && typeof value !== 'string')
      throw new HttpError(422, 'default_project must be a project id or null.')
    let projectId: number | null = null
    if (typeof value === 'string') {
      const project = (await activeProjects(teamId)).find(candidate => candidate.uuid === value)
      if (!project)
        throw new HttpError(422, 'default_project must be one of the team\'s projects that is not archived.')
      projectId = Number(project.id)
    }
    if ((value ?? null) !== before.default_project) {
      set.default_project_id = projectId
      changes.default_project = { from: before.default_project, to: value ?? null }
    }
  }

  if ('usage_warnings' in input) {
    if (typeof input.usage_warnings !== 'boolean')
      throw new HttpError(422, 'usage_warnings must be true or false.')
    if (input.usage_warnings !== before.usage_warnings) {
      set.usage_warnings = input.usage_warnings
      changes.usage_warnings = { from: before.usage_warnings, to: input.usage_warnings }
    }
  }

  if (Object.keys(set).length === 0)
    return before

  await db.updateTable('teams').set({ ...set, updated_at: new Date().toISOString() } as never).where('id', '=', teamId).execute()
  await logActivity({
    type: 'team.settings_updated',
    description: 'Changed the team\'s settings',
    subject: { type: 'Team', id: teamId },
    teamId,
    changes,
  })
  return (await teamSettings(teamId))!
}

/** Clear the default project when it is archived, so the dashboard never opens on one. */
export async function clearDefaultProject(teamId: number, projectId: number): Promise<void> {
  await db.updateTable('teams').set({ default_project_id: null, updated_at: new Date().toISOString() } as never)
    .where('id', '=', teamId)
    .where('default_project_id', '=', projectId)
    .execute()
}
