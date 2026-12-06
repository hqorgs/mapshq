import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { response } from '@stacksjs/router'
import { updateTeamSettings } from '../../Support/team-settings'

/**
 * `PATCH /api/team/settings` `{ default_project?, usage_warnings? }` (#125).
 * `default_project` is a project uuid of the team that is not archived, or
 * null for none. Owners and admins only (`members.manage`); each change is
 * filed in the audit log. The team's name is the framework's
 * `PATCH /api/teams/{id}`.
 */
export default new Action({
  name: 'UpdateTeamSettingsAction',
  description: 'Change the current team\'s settings',
  method: 'PATCH',

  async handle(request) {
    const teamId = await resolveAuthenticatedTeamId(request as unknown as TeamAuthRequest)
    if (!teamId)
      return response.error('You must belong to a team.', 403)
    const body: Record<string, unknown> = {}
    for (const field of ['default_project', 'usage_warnings']) {
      if (request.has(field))
        body[field] = request.get(field)
    }
    return response.json({ data: await updateTeamSettings(Number(teamId), body) })
  },
})
