/**
 * Shared project rules (#69): slugs, and loading a project only through the
 * requester's team, so no action can reach another team's project.
 */

import type { TeamAuthRequest } from '@stacksjs/auth'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { HttpError } from '@stacksjs/error-handling'
import { slugify } from '@stacksjs/strings'
import Project from '../Models/Project'

/** URL-safe slug from a project name, at most 100 characters. */
export function projectSlug(name: string): string {
  return slugify(name).toLowerCase().slice(0, 100).replace(/-+$/, '') || 'project'
}

/** The requester's current team id, or 403. */
export async function requireTeamId(request: TeamAuthRequest): Promise<number> {
  const teamId = await resolveAuthenticatedTeamId(request)
  if (!teamId)
    throw new HttpError(403, 'You must belong to a team to manage projects.')
  return teamId
}

/** A project of the requester's team by uuid, or 404 (never 403, so ids of other teams' projects are not confirmed). */
export async function findTeamProject(request: TeamAuthRequest, uuid: string) {
  const teamId = await requireTeamId(request)
  const project = await Project.where('uuid', uuid).where('team_id', teamId).first()
  if (!project)
    throw new HttpError(404, 'Project not found.')
  return project
}

const teamOfProject = new Map<number, number>()
const MAX_CACHED_PROJECTS = 20_000

/**
 * The team a project belongs to, for the `/v1` hot path (#74), or null when
 * there is no such project. A project never changes team, so the answer is
 * remembered for the life of the process.
 */
export async function projectTeamId(projectId: number): Promise<number | null> {
  const known = teamOfProject.get(projectId)
  if (known !== undefined) {
    teamOfProject.delete(projectId)
    teamOfProject.set(projectId, known)
    return known
  }
  const project = await Project.find(projectId)
  if (!project)
    return null
  const teamId = Number(project.team_id)
  if (teamOfProject.size >= MAX_CACHED_PROJECTS)
    teamOfProject.delete(teamOfProject.keys().next().value!)
  teamOfProject.set(projectId, teamId)
  return teamId
}

/** Forget remembered project teams (tests, whose databases reuse ids after a reset). */
export function clearProjectTeamCache(): void {
  teamOfProject.clear()
}

/** A slug not yet used by another project of the team: `name`, `name-2`, `name-3`, ... */
export async function uniqueSlug(teamId: number, name: string, exceptId?: number): Promise<string> {
  const base = projectSlug(name)
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? base : `${base.slice(0, 96)}-${n}`
    const clash = await Project.where('team_id', teamId).where('slug', candidate).first()
    if (!clash || clash.id === exceptId)
      return candidate
  }
}
