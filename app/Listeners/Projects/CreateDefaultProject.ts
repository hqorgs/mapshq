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
export default defineListener({
  listensTo: 'user:registered',
  async handle(event) {
    if (!event.id)
      return
    const owned = await db.selectFrom('team_members')
      .select(['team_id'])
      .where('user_id', '=', Number(event.id))
      .where('role', '=', 'owner')
      .execute() as Array<{ team_id: number }>
    if (owned.length !== 1) {
      log.warn(`[projects] user ${event.id} signed up owning ${owned.length} teams; no default project was created`)
      return
    }
    const teamId = Number(owned[0]!.team_id)
    if (await Project.where('team_id', teamId).first())
      return
    const project = await Project.create({ name: DEFAULT_PROJECT_NAME, slug: await uniqueSlug(teamId, DEFAULT_PROJECT_NAME), team_id: teamId })
    await db.updateTable('teams')
      .set({ default_project_id: Number(project.id) } as never)
      .where('id', '=', teamId)
      .where('default_project_id', 'is', null)
      .execute()
  },
})
