import { Action } from '@stacksjs/actions/runtime'
import { resolveMembershipForUser } from '@stacksjs/auth'
import { authenticatedUser } from '@stacksjs/auth/middleware'
import { response } from '@stacksjs/router'
import { noticePreferences } from '../../Support/team-notices'

/**
 * `GET /api/account/notifications`: which team emails the signed-in person
 * receives (#125), with whether their role in the current team gets each one
 * and whether it reaches them regardless because they own the team.
 */
export default new Action({
  name: 'NotificationSettingsAction',
  description: 'The signed-in person\'s team email settings',
  method: 'GET',

  async handle(request) {
    const user = await authenticatedUser(request as never)
    if (!user?.id)
      return response.json({ message: 'Unauthorized' }, { status: 401 })
    const membership = await resolveMembershipForUser(Number(user.id), request as never)
    return response.json({ data: await noticePreferences(Number(user.id), membership ? String(membership.role ?? 'viewer') : null) })
  },
})
