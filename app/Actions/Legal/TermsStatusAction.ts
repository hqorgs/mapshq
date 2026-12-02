import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { response } from '@stacksjs/router'
import Team from '../../Models/Team'
import { termsStatus } from '../../Legal/terms'

/**
 * The current team's terms status (#87): the version in force, the one the
 * team accepted and when, and whether it must accept before continuing. The
 * sign-in flow reads this to show the re-acceptance prompt.
 */
export default new Action({
  name: 'TermsStatusAction',
  description: 'Terms of service acceptance status for the current team',
  method: 'GET',

  async handle(request) {
    const teamId = await resolveAuthenticatedTeamId(request as unknown as TeamAuthRequest)
    if (!teamId)
      return response.error('You must belong to a team.', 403)
    const team = await Team.find(teamId)
    if (!team)
      return response.error('Team not found.', 404)
    return response.json({ data: termsStatus(team as never) })
  },
})
