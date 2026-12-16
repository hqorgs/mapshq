/**
 * Shared project rules (#69): slugs, and loading a project only through the
 * requester's team, so no action can reach another team's project.
 */

import type { TeamAuthRequest } from '@stacksjs/auth'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { HttpError } from '@stacksjs/error-handling'
import { slugify } from '@stacksjs/strings'
import Project from '../Models/Project'

/**
 * URL-safe slug from a project name, at most 100 characters: letters, digits
 * and hyphens only. `strict` matters: without it `slugify` keeps `!`, `*`,
 * `(`, `'`, `:` and `@`, which a slug in a URL cannot hold unescaped.
 */
export function projectSlug(name: string): string {
  return slugify(name, { strict: true, lower: true }).slice(0, 100).replace(/-+$/, '') || 'project'
}

/**
 * The slug the same name got before slugs were strict. A project created
 * then keeps the slug it was stored with, so anything that finds a project by
 * its name has to look under this one too.
 */
export function legacyProjectSlug(name: string): string {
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

const PROJECT_CACHE_TTL_MS = 30_000
const MAX_CACHED_PROJECTS = 20_000
const teamOfProject = new Map<number, { teamId: number, expiresAt: number }>()

/**
 * The team a project belongs to, for the `/v1` hot path (#74), or null when
 * there is no such project (or it was deleted). Entries expire after 30s to
 * stay aligned with API key cache TTL.
 */
export async function projectTeamId(projectId: number): Promise<number | null> {
  const now = Date.now()
  const known = teamOfProject.get(projectId)
  if (known && known.expiresAt > now) {
    // Least recently used goes first: a hit moves the project to the back.
    teamOfProject.delete(projectId)
    teamOfProject.set(projectId, known)
    return known.teamId
  }
  const project = await Project.find(projectId)
  if (!project) {
    teamOfProject.delete(projectId)
    return null
  }
  const teamId = Number(project.team_id)
  teamOfProject.delete(projectId)
  if (teamOfProject.size >= MAX_CACHED_PROJECTS)
    teamOfProject.delete(teamOfProject.keys().next().value!)
  teamOfProject.set(projectId, { teamId, expiresAt: now + PROJECT_CACHE_TTL_MS })
  return teamId
}

/** Forget one project's cached team id (e.g. on archive/delete). */
export function evictProjectTeamCache(projectId: number): void {
  teamOfProject.delete(projectId)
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
