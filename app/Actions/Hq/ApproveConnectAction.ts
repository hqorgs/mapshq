import { Action } from '@stacksjs/actions/runtime'
import { authenticatedUser } from '@stacksjs/auth/middleware'
import { HttpError } from '@stacksjs/error-handling'
import { log } from '@stacksjs/logging'
import { ConnectRefusedError } from '../../Hq/adapter'
import { approvingMember } from '../../Hq/approval'
import { inviteBundle } from '../../Hq/bundle'
import { emailVerified, json } from '../../Hq/respond'
import { hq } from '../../Hq/service'

/**
 * `POST /api/cli/connect/{code}/approve`: approving hands a project's keys to
 * whoever holds the code, so it takes a signed-in session, the CSRF token, and
 * the confirmation code from the terminal that started the connect: the package
 * provisions nothing on a mismatch.
 */
export default new Action({
  name: 'ApproveConnectAction',
  description: 'Approve an app connecting to a MapsHQ project (#109)',

  async handle(request: any) {
    const user = await authenticatedUser(request)
    if (!user?.id)
      return json({ error: 'Sign in to approve this connection.' }, 401)
    // Connecting issues keys, which need a verified email address (#71), as
    // creating them in the dashboard does.
    if (!emailVerified(user))
      return json({ error: 'Verify your email address before connecting an app: open the link we sent when you signed up, then approve again.', reason: 'email_not_verified' }, 403)

    try {
      const member = await approvingMember(Number(user.id), request.jsonBody?.team, request)
      const result = await hq.approveConnect(String(request.params?.code ?? ''), member, request.jsonBody?.confirm)
      if (result.ok)
        return json({ ok: true, project: result.project, bundleSent: await inviteBundle(request.jsonBody?.bundle, Number(user.id), String(result.project.id)) })
      if (result.reason === 'confirmation_mismatch')
        return json({ error: 'That code does not match. Enter the confirmation code your terminal is showing.', reason: result.reason }, 422)
      if (result.reason === 'already_approved')
        return json({ error: 'This connection was already approved.', reason: result.reason }, 409)
      return json({ error: 'This connection request has expired. Run the command again.', reason: result.reason }, 410)
    }
    catch (error) {
      if (error instanceof ConnectRefusedError)
        return json({ error: error.message, reason: error.reason }, 409)
      if (error instanceof HttpError)
        return json({ error: error.message }, error.status)
      log.error(`[hq] could not approve a connect: ${error instanceof Error ? error.message : String(error)}`)
      return json({ error: 'Could not approve the connection. Please try again.' }, 500)
    }
  },
})
