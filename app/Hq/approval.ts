import type { HqUser } from './adapter'
import { membershipInTeam, resolveMembershipForUser } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { HttpError } from '@stacksjs/error-handling'
import { termsStatus } from '../Legal/terms'
import Team from '../Models/Team'
import { roleCan } from '../Support/team-permissions'
import { hasSecondFactor, teamRequiresTwoFactor } from '../Support/two-factor'
import { sqlProjectStore } from './service'

/**
 * Who may approve a connect, and for which team (#110). Approving creates or
 * reuses a project and mints two keys, so the member needs `projects.manage`
 * and `keys.manage` in that team, and the team must have accepted the
 * current terms, as for any key. A team that requires two-factor
 * authentication (#72) needs the member to have it, as key management does.
 */

export interface ApprovableTeam {
  id: number
  name: string
  current: boolean
  /** The team's existing project for this app, which approving reuses; null when one would be created. */
  project: { id: string, name: string, archived: boolean } | null
}

const canConnect = (role: string | null | undefined): boolean => roleCan(role, 'projects.manage') && roleCan(role, 'keys.manage')

/** The teams a member may approve `app` for, the current one first. */
export async function approvableTeams(userId: number, app: string, request: unknown): Promise<ApprovableTeam[]> {
  const current = await resolveMembershipForUser(userId, request as never)
  const rows = await db.selectFrom('team_members')
    .innerJoin('teams', 'teams.id', '=', 'team_members.team_id')
    .select(['teams.id as id', 'teams.name as name', 'team_members.role as role'])
    .where('team_members.user_id', '=', userId)
    .where('team_members.status', '=', 'active')
    .orderBy('teams.name')
    .execute() as Array<{ id: number, name: string, role: string }>
  const teams: ApprovableTeam[] = []
  for (const row of rows.filter(r => canConnect(r.role))) {
    const project = await sqlProjectStore.findByName(Number(row.id), app)
    teams.push({
      id: Number(row.id),
      name: String(row.name),
      current: Number(row.id) === current?.teamId,
      project: project ? { id: project.id, name: project.name, archived: project.archived } : null,
    })
  }
  return teams.sort((a, b) => Number(b.current) - Number(a.current))
}

/**
 * The approving member for `requestedTeam`, or for their current team when it
 * is absent: 403 when they may not connect apps there or its terms are not
 * accepted, 404 when they are not in it.
 */
export async function approvingMember(userId: number, requestedTeam: unknown, request: unknown): Promise<HqUser> {
  let teamId: number
  let role: string | null | undefined
  if (requestedTeam === undefined || requestedTeam === null || requestedTeam === '') {
    const current = await resolveMembershipForUser(userId, request as never)
    if (!current)
      throw new HttpError(403, 'You must belong to a team to connect an app.')
    teamId = current.teamId
    role = current.role
  }
  else {
    teamId = Number(requestedTeam)
    const membership = Number.isInteger(teamId) && teamId > 0 ? await membershipInTeam(userId, teamId) : null
    if (!membership)
      throw new HttpError(404, 'Team not found.')
    role = membership.role
  }
  if (!canConnect(role))
    throw new HttpError(403, 'Only the team\'s owners, admins and members can connect apps.')
  const team = await Team.find(teamId)
  const { teamSuspension } = await import('../Support/suspension')
  const suspension = await teamSuspension(teamId)
  if (suspension)
    throw new HttpError(403, suspension.reason)
  if (termsStatus((team ?? {}) as never).required)
    throw new HttpError(403, 'Accept the terms of service for this team in the dashboard, then approve again.')
  if (await teamRequiresTwoFactor(teamId) && !await hasSecondFactor(userId))
    throw new HttpError(403, 'This team requires two-factor authentication. Turn it on in your security settings, then approve again.')
  return { id: userId, teamId }
}
