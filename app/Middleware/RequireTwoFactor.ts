import type { TeamAuthRequest } from '@stacksjs/auth'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { authenticatedUser } from '@stacksjs/auth/middleware'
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
 * It guards key management (routes/api.ts). The public `/v1` API is
 * authenticated by key and never passes through it: requiring two-factor
 * authentication of people does not stop a team's integrations.
 *
 * Usage: `route.group({ middleware: ['auth', 'team', 'twoFactor'] }, ...)`.
 */
export default new Middleware({
  name: 'RequireTwoFactor',
  priority: 4,

  async handle(request) {
    const teamId = await resolveAuthenticatedTeamId(request as unknown as TeamAuthRequest)
    if (!teamId || !await teamRequiresTwoFactor(Number(teamId)))
      return

    const user = await authenticatedUser(request as never)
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
