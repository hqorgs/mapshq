import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { formReturnLocation, wantsFormRedirect } from '@stacksjs/defaults/app/Actions/form-return.ts'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation/runtime'
import { recordTermsAcceptance, TermsVersionMismatch } from '../../Legal/terms'

/**
 * Record that the signed-in user's current team accepts the terms of service
 * (#87). `version` is the version the person was shown; it must be the one in
 * force (`legal.termsVersion`), or the answer is 409 and nothing is recorded.
 *
 * A browser form post (resources/views/legal/accept.stx) is sent back to its
 * `return` path with `?terms=accepted`; a script gets the status as JSON.
 */
export default new Action({
  name: 'AcceptTermsAction',
  description: 'Accept the current terms of service for the current team',
  method: 'POST',

  validations: {
    version: {
      rule: schema.string().required().max(32),
      message: 'The terms version being accepted is required.',
    },
  },

  async handle(request) {
    const teamId = await resolveAuthenticatedTeamId(request as unknown as TeamAuthRequest)
    if (!teamId)
      return response.error('You must belong to a team to accept the terms.', 403)

    try {
      const status = await recordTermsAcceptance(teamId, String(request.get('version')))
      if (wantsFormRedirect(request.headers))
        return response.redirect(formReturnLocation({ target: request.get('return'), referer: request.headers.get('referer'), param: 'terms', outcome: 'accepted' }), 303)
      return response.json({ data: status })
    }
    catch (error) {
      if (error instanceof TermsVersionMismatch)
        return response.json({ code: 'terms_version_mismatch', message: error.message, current: error.current }, { status: 409 })
      throw error
    }
  },
})
