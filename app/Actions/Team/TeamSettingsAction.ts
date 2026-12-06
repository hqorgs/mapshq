import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { response } from '@stacksjs/router'
import { teamSettings } from '../../Support/team-settings'

/**
 * `GET /api/team/settings`: the current team's name, default project, whether
 * it gets early usage warnings, and the projects a default may be chosen from
 * (#125). Every member may read them; owners and admins change them.
 */
export default new Action({
  name: 'TeamSettingsAction',
  description: 'The current team\'s settings',
  method: 'GET',

  async handle(request) {
    const teamId = await resolveAuthenticatedTeamId(request as unknown as TeamAuthRequest)
    if (!teamId)
      return response.error('You must belong to a team.', 403)
    const settings = await teamSettings(Number(teamId))
    if (!settings)
      return response.error('You must belong to a team.', 403)
    return response.json({ data: settings })
  },
})
