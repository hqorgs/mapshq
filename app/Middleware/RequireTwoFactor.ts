import type { TeamAuthRequest } from '@stacksjs/auth'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { authenticatedUser } from '@stacksjs/auth/middleware'
import { db } from '@stacksjs/database'
import { Middleware } from '@stacksjs/router'
import { ENROL_URL, hasSecondFactor, teamRequiresTwoFactor, twoFactorRequiredBody } from '../Support/two-factor'

/**
 * The team two-factor requirement (#72), after `auth` and `team`.
 *
 * When the current team requires it and the signed-in member has neither an
 * authenticator app nor a passkey, a page request is redirected to the
 * security settings, and any other request is refused with 403 and
 * `code: two_factor_required`, with the URL to enrol at.
 *
 * It guards every dashboard page but the one a member enrols on, and the
 * team's APIs (routes/api.ts, #125). The public `/v1` API is authenticated
 * by key and never passes through it: requiring two-factor authentication of
 * people does not stop a team's integrations.
 *
 * `twoFactor` judges the member's current team. `twoFactor:pathTeam` judges
 * the team in the route's `{id}` instead, for the framework's
 * `/api/teams/{id}/…` people routes, so a member cannot manage a team that
 * requires a second factor from another team that does not. A requester who
 * is not an active member of that team is left to the action, which answers
 * 404 without saying what the team requires.
 *
 * Usage: `route.group({ middleware: ['auth', 'team', 'twoFactor'] }, ...)`.
 */
export default new Middleware({
  name: 'RequireTwoFactor',
  priority: 4,

  async handle(request) {
    const mode = (request as { _middlewareParams?: Record<string, unknown> })._middlewareParams?.twoFactor
    const user = await authenticatedUser(request as never)
    const teamId = mode === 'pathTeam'
      ? await pathTeamOf(request as never, user?.id)
      : await resolveAuthenticatedTeamId(request as unknown as TeamAuthRequest)
    if (!teamId || !await teamRequiresTwoFactor(Number(teamId)))
      return

    if (!user?.id || await hasSecondFactor(Number(user.id)))
      return

    const accept = request.headers.get('accept') ?? ''
    if (request.method === 'GET' && accept.includes('text/html')) {
      const url = new URL(request.url)
      throw new Response(null, { status: 303, headers: { Location: `${ENROL_URL}?required=1&return=${encodeURIComponent(`${url.pathname}${url.search}`)}` } })
    }

    // A Response rather than an HttpError, so the client gets the code and the URL.
    throw Response.json(twoFactorRequiredBody(), { status: 403 })
  },
})

/** The route's `{id}` team, when the requester is an active member of it; null otherwise. */
async function pathTeamOf(request: { getParam?: (name: string) => unknown }, userId: unknown): Promise<number | null> {
  const teamId = Number(request.getParam?.('id'))
  if (!Number.isInteger(teamId) || teamId < 1 || !userId)
    return null
  const member = await db.selectFrom('team_members').select(['id'])
    .where('team_id', '=', teamId)
    .where('user_id', '=', Number(userId))
    .where('status', '=', 'active')
    .executeTakeFirst()
  return member ? teamId : null
}
