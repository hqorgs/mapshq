import { Action } from '@stacksjs/actions/runtime'
import { resolveMembershipForUser } from '@stacksjs/auth'
import { authenticatedUser } from '@stacksjs/auth/middleware'
import { response } from '@stacksjs/router'
import { roleCan } from '../../Support/team-permissions'
import { hasSecondFactor, teamRequiresTwoFactor } from '../../Support/two-factor'

/**
 * The current team's security settings, for the security page (#72): whether
 * the team requires a second factor, whether the signed-in member has one,
 * and whether they may change the requirement.
 */
export default new Action({
  name: 'TeamSecurityAction',
  description: 'The current team\'s two-factor requirement',
  method: 'GET',

  async handle(request) {
    const user = await authenticatedUser(request as never)
    if (!user?.id)
      return response.json({ message: 'Unauthorized' }, { status: 401 })
    const membership = await resolveMembershipForUser(Number(user.id), request as never)
    if (!membership)
      return response.error('You must belong to a team.', 403)
    return response.json({
      data: {
        require_two_factor: await teamRequiresTwoFactor(membership.teamId),
        has_second_factor: await hasSecondFactor(Number(user.id)),
        can_manage: roleCan(membership.role, 'members.manage'),
      },
    })
  },
})
