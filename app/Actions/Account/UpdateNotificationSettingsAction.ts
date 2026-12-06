import { Action } from '@stacksjs/actions/runtime'
import { resolveMembershipForUser } from '@stacksjs/auth'
import { authenticatedUser } from '@stacksjs/auth/middleware'
import { response } from '@stacksjs/router'
import { isTeamNotice, noticePreferences, setNoticePreferences } from '../../Support/team-notices'

/**
 * `PUT /api/account/notifications` `{ notices: { usage_warning: false, ... } }`
 * (#125): turn team emails on or off for the signed-in person, in every team
 * they belong to. Unknown notices are refused, so a typo is not silently kept.
 */
export default new Action({
  name: 'UpdateNotificationSettingsAction',
  description: 'Change the signed-in person\'s team email settings',
  method: 'PUT',

  async handle(request) {
    const user = await authenticatedUser(request as never)
    if (!user?.id)
      return response.json({ message: 'Unauthorized' }, { status: 401 })
    const notices = request.get('notices')
    if (!notices || typeof notices !== 'object' || Array.isArray(notices))
      return response.json({ message: 'notices must map each notice to true or false.' }, { status: 422 })
    const choices: Record<string, boolean> = {}
    for (const [notice, enabled] of Object.entries(notices as Record<string, unknown>)) {
      if (!isTeamNotice(notice))
        return response.json({ message: `Unknown notice: ${notice}.`, errors: { notices: [`Unknown notice: ${notice}.`] } }, { status: 422 })
      if (typeof enabled !== 'boolean')
        return response.json({ message: `${notice} must be true or false.`, errors: { notices: [`${notice} must be true or false.`] } }, { status: 422 })
      choices[notice] = enabled
    }
    await setNoticePreferences(Number(user.id), choices)
    const membership = await resolveMembershipForUser(Number(user.id), request as never)
    return response.json({ data: await noticePreferences(Number(user.id), membership ? String(membership.role ?? 'viewer') : null) })
  },
})
