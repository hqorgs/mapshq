import { inviteBundle } from '../app/Hq/bundle'
/**
 * MapsHQ as an HQ service (#109, #110): the connect and usage endpoints of
 * `@stacksjs/hq/service`, at the paths every HQ client calls.
 *
 *   POST /api/cli/connect                  -> { code, approveUrl, confirmCode }
 *   GET  /api/cli/connect/{code}           -> pending | approved + keys (once) | expired
 *   GET  /api/v1/usage       (read key)    -> [{ meter, used, limit, period, state, upgradeUrl }]
 *   GET  /api/cli/connect/{code}/describe  -> the app asking and the teams it can join (signed in)
 *   POST /api/cli/connect/{code}/approve   -> the approve page's action (signed in)
 *
 * `buddy hq:connect mapshq` drives the first two; the connected app's server
 * reads the third with its read key. Registered at the root in app/Routes.ts.
 */

import type { HqRequest } from '@stacksjs/hq/service'
import { authenticatedUser } from '@stacksjs/auth/middleware'
import { HttpError } from '@stacksjs/error-handling'
import { log } from '@stacksjs/logging'
import { route } from '@stacksjs/router'
import { ConnectRefusedError } from '../app/Hq/adapter'
import { approvableTeams, approvingMember } from '../app/Hq/approval'
import { hq } from '../app/Hq/service'

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

/** Whether the signed-in person has opened the link their verification email carried (#71). */
function emailVerified(user: { email_verified_at?: unknown }): boolean {
  return user.email_verified_at !== null && user.email_verified_at !== undefined && user.email_verified_at !== ''
}

/** The router has already parsed the body, so hand the package what it read. */
function hqRequest(request: any): HqRequest {
  return {
    url: String(request.url),
    method: request.method,
    headers: request.headers,
    params: request.params,
    json: async () => request.jsonBody ?? {},
  }
}

// Anyone can ask for a code, and each is a row for ten minutes: ten a minute
// per address is far more than a CLI needs and bounds what a script can pile
// up. Called by a CLI, with no browser and no cookie, so there is nothing to forge.
route.post('/api/cli/connect', (request: any) => hq.startConnect(hqRequest(request))).rateLimit(10, 'minute').skipCsrf()

// A CLI polls about once a second while the person approves.
route.get('/api/cli/connect/{code}', (request: any) => hq.pollConnect(hqRequest(request), String(request.params?.code ?? ''))).rateLimit(120, 'minute')

route.get('/api/v1/usage', (request: any) => hq.usage(hqRequest(request))).rateLimit(60, 'minute').monitor({ expect: [401] })

// Which app is asking, and the teams the member may connect it to. Signed in
// only, and an unknown, expired or approved code all answer the same 404, so
// the page cannot be used to test codes.
route.get('/api/cli/connect/{code}/describe', async (request: any) => {
  const user = await authenticatedUser(request)
  if (!user?.id)
    return json({ error: 'Sign in to approve this connection.' }, 401)
  const described = await hq.describeConnect(String(request.params?.code ?? ''))
  if (!described)
    return json({ error: 'This connection request is no longer valid.' }, 404)
  return json({ app: described.app, expires_at: new Date(described.expiresAt).toISOString(), verified: emailVerified(user), teams: await approvableTeams(Number(user.id), described.app, request) })
}).middleware('auth').rateLimit(30, 'minute')

// Approving hands a project's keys to whoever holds the code, so it takes a
// signed-in session, the CSRF token, and the confirmation code from the
// terminal that started the connect: the package provisions nothing on a
// mismatch. Six characters at ten tries a minute per person cannot be guessed
// in the ten minutes a connect lives.
route.post('/api/cli/connect/{code}/approve', async (request: any) => {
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
}).middleware('auth').rateLimit(10, 'minute')
