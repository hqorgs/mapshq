import { db } from '@stacksjs/database'
import { defineListener } from '@stacksjs/events'
import { log } from '@stacksjs/logging'
import Project from '../../Models/Project'
import { uniqueSlug } from '../../Support/projects'

/** The project a new account starts with: keys need one to belong to. */
export const DEFAULT_PROJECT_NAME = 'Default project'

/**
 * A new account starts with a project (#71): signing up creates the personal
 * team (config/auth.ts `registration.personalTeams`), and this gives that team
 * its first project and makes it the one the dashboard opens on, so the first
 * thing a new user can do is create a key in it. A user who already owned a
 * team when this runs is not a sign-up, and a team that already has a project
 * keeps what it has.
 */
/**
 * Give the one team `userId` owns its first project, made the team's default,
 * and return that team's id; a team that already has a project keeps it. Null
 * when the user owns no team or several (not a sign-up).
 */
export async function ensureDefaultProject(userId: number): Promise<number | null> {
  const owned = await db.selectFrom('team_members')
    .select(['team_id'])
    .where('user_id', '=', userId)
    .where('role', '=', 'owner')
    .execute() as Array<{ team_id: number }>
  if (owned.length !== 1) {
    log.warn(`[projects] user ${userId} signed up owning ${owned.length} teams; no default project was created`)
    return null
  }
  const teamId = Number(owned[0]!.team_id)
  if (await Project.where('team_id', teamId).first())
    return teamId
  const project = await Project.create({ name: DEFAULT_PROJECT_NAME, slug: await uniqueSlug(teamId, DEFAULT_PROJECT_NAME), team_id: teamId })
  await db.updateTable('teams')
    .set({ default_project_id: Number(project.id) } as never)
    .where('id', '=', teamId)
    .where('default_project_id', 'is', null)
    .execute()
  return teamId
}

export default defineListener({
  listensTo: 'user:registered',
  async handle(event) {
    if (!event.id)
      return
    await ensureDefaultProject(Number(event.id))
  },
})
