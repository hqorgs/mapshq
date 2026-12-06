/**
 * Who the signed-in person is in their current team (#125): the team, their
 * role, what that role may do (config/mapshq.ts `teamPermissions`), and every
 * team they belong to, for the team switcher. Pages ask once and show only the
 * controls the role holds; the API still checks each request.
 */

import type { TeamPermission } from './team-permissions'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { roleCan } from './team-permissions'

export interface TeamContext {
  team: { id: number, name: string, default_project: string | null }
  role: string
  permissions: Record<TeamPermission, boolean>
  teams: Array<{ id: number, name: string, role: string, current: boolean }>
}

/** Every permission, answered for `role`. */
export function permissionsOf(role: string | null): Record<TeamPermission, boolean> {
  const answers = {} as Record<TeamPermission, boolean>
  for (const permission of Object.keys(config.mapshq.teamPermissions) as TeamPermission[])
    answers[permission] = roleCan(role, permission)
  return answers
}

/** The context of `userId` in `teamId`, the team their membership resolved to. */
export async function teamContext(userId: number, teamId: number, role: string): Promise<TeamContext | null> {
  const team = await db.selectFrom('teams').select(['id', 'name', 'default_project_id']).where('id', '=', teamId).executeTakeFirst() as { id: number, name: string, default_project_id: number | null } | undefined
  if (!team)
    return null
  const project = team.default_project_id
    ? await db.selectFrom('projects').select(['uuid']).where('id', '=', Number(team.default_project_id)).where('team_id', '=', teamId).where('archived_at', 'is', null).executeTakeFirst() as { uuid: string } | undefined
    : undefined
  const memberships = await db.selectFrom('team_members')
    .innerJoin('teams', 'teams.id', '=', 'team_members.team_id')
    .select(['teams.id as id', 'teams.name as name', 'team_members.role as role'])
    .where('team_members.user_id', '=', userId)
    .where('team_members.status', '=', 'active')
    .execute() as Array<{ id: number, name: string, role: string | null }>
  return {
    team: { id: Number(team.id), name: String(team.name), default_project: project?.uuid ?? null },
    role,
    permissions: permissionsOf(role),
    teams: memberships
      .map(row => ({ id: Number(row.id), name: String(row.name), role: String(row.role ?? 'viewer'), current: Number(row.id) === teamId }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }
}
