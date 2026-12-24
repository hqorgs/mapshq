import type { TeamAuthRequest } from '@stacksjs/auth'
import { getTraceId, Middleware } from '@stacksjs/router'
import type { ApiErrorCode } from '../Support/ApiError'
import { ApiError, problemResponse } from '../Support/ApiError'
import { findTeamKey, isKeyActive } from '../Support/apiKeys'
import { attachMapsKey, buildMapsKeyContext } from '../Support/mapsKeyContext'

/** Refuse with a problem body: never 401, which the dashboard reads as "signed out". */
function refuse(code: ApiErrorCode, detail: string): never {
  throw problemResponse(new ApiError(code, detail), getTraceId())
}

/**
 * The key a dashboard playground request runs as (#124).
 *
 * The playground never holds a key: the member chooses one of their team's
 * keys, and the page names it by its id and its project's (`project`, `key`
 * query parameters). This middleware finds that key through the requester's
 * team, so another team's project or key is a 404, and puts it on the request
 * exactly as `RequireMapsKey` does for `/v1`, labelled `source: 'playground'`.
 * The same actions answer, the same meter counts the request (usage shows
 * the playground part apart), and `debug=1` is honoured without the key
 * holding the `debug` scope (app/Search/debug.ts).
 *
 * The key must be active and hold the route's scope (`playgroundKey:geocode`),
 * and its team must not be suspended. Origin and IP restrictions are not
 * applied: they govern where the key itself may be presented, and here it is
 * never presented, the member's session is.
 *
 * After `auth` and `team` (3, declared after them) and before `meter` (3,
 * declared on the route), so the meter sees the key.
 */
export default new Middleware({
  name: 'PlaygroundKey',
  priority: 3,

  async handle(request) {
    const raw = (request as { _middlewareParams?: Record<string, unknown> })._middlewareParams?.playgroundKey
    const scopes = typeof raw === 'string' ? raw.split(',').map(s => s.trim()).filter(Boolean) : []
    const params = new URL(request.url).searchParams
    const project = params.get('project')?.trim()
    const keyId = params.get('key')?.trim()
    if (!project || !keyId)
      refuse('invalid_parameter', 'Choose a project and a key to run the request as (`project` and `key`)')

    const { key } = await findTeamKey(request as unknown as TeamAuthRequest, project, keyId)
    if (!isKeyActive(key))
      refuse('conflict', `The key "${key.name}" is revoked or expired; choose an active key`)
    if (key.suspendedAt)
      refuse('key_suspended', `The key "${key.name}" is on hold after unusual use; contact support, or choose another`)
    const missing = scopes.filter(scope => !key.scopes.includes(scope))
    if (missing.length)
      refuse('scope_not_allowed', `The key "${key.name}" does not have the ${missing.join(', ')} scope this request needs`)

    const accepted = await buildMapsKeyContext(key, 'playground')
    if (!accepted.ok) {
      if (accepted.refusal.reason === 'no_project')
        refuse('not_found', 'This key belongs to no project')
      refuse('team_suspended', accepted.refusal.detail)
    }
    attachMapsKey(request, accepted.context)
    const req = request as { _responseHeaders?: Record<string, string> }
    req._responseHeaders = { ...req._responseHeaders, 'X-MapsHQ-Playground': '1' }
  },
})
