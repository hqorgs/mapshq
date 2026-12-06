import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { authenticatedUser } from '@stacksjs/auth/middleware'
import { db } from '@stacksjs/database'
import { logActivity } from '@stacksjs/orm'
import { response } from '@stacksjs/router'
import { ENROL_URL, hasSecondFactor, teamRequiresTwoFactor } from '../../Support/two-factor'

/**
 * Require two-factor authentication of every member of the current team, or
 * stop requiring it (#72). Owners and admins only (`members.manage`).
 *
 * Turning it on needs the person doing it to have a second factor already, so
 * a team cannot be locked out by the setting that was meant to protect it.
 * Members without one keep their API keys working; they are sent to enrol the
 * next time they open key management.
 */
export default new Action({
  name: 'UpdateTeamSecurityAction',
  description: 'Require two-factor authentication for the current team',
  method: 'PATCH',

  async handle(request) {
    const teamId = await resolveAuthenticatedTeamId(request as unknown as TeamAuthRequest)
    if (!teamId)
      return response.error('You must belong to a team to change its security settings.', 403)

    const raw = request.get('require_two_factor')
    if (typeof raw !== 'boolean')
      return response.json({ message: 'require_two_factor must be true or false.' }, { status: 422 })

    const before = await teamRequiresTwoFactor(Number(teamId))
    if (raw !== before) {
      const user = await authenticatedUser(request as never)
      if (!user?.id || !await hasSecondFactor(Number(user.id)))
        return response.json({ code: 'two_factor_required', message: raw ? 'Turn on two-factor authentication for yourself before requiring it of your team.' : 'Turn on two-factor authentication before changing your team\'s two-factor policy.', enrol_url: ENROL_URL }, { status: 409 })
    }

    if (raw !== before) {
      await db.updateTable('teams').set({ require_two_factor: raw, updated_at: new Date().toISOString() } as never).where('id', '=', Number(teamId)).execute()
      await logActivity({
        type: raw ? 'team.two_factor_required' : 'team.two_factor_not_required',
        description: raw ? 'Required two-factor authentication for every member' : 'Stopped requiring two-factor authentication',
        subject: { type: 'Team', id: Number(teamId) },
        teamId: Number(teamId),
        changes: { require_two_factor: { from: before, to: raw } },
      })
    }

    return response.json({ data: { require_two_factor: raw } })
  },
})
