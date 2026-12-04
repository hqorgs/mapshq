import type { ApiKeyRecord } from '@stacksjs/auth'
import { verifyApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { getTraceId, Middleware } from '@stacksjs/router'
import type { ApiErrorCode } from '../Support/ApiError'
import type { MapsEntitlements } from '../Billing/entitlements'
import { entitlementsFor } from '../Billing/entitlements'
import { ApiError, problemResponse } from '../Support/ApiError'
import { projectTeamId } from '../Support/projects'

/** The verified key, its project and team, and the team's plan: for actions, the limiter, metering (#75) and logging. */
export interface MapsKeyContext {
  key: ApiKeyRecord
  projectId: number
  teamId: number
  entitlements: MapsEntitlements
}

const FAILURE_CODES = {
  missing: 'missing_key',
  unknown: 'invalid_key',
  revoked: 'invalid_key',
  expired: 'invalid_key',
  origin: 'origin_not_allowed',
  scope: 'scope_not_allowed',
  ip: 'ip_not_allowed',
} as const

/** Refuse the request with a problem body (#63): a Response, so the code survives the error renderer. */
function refuse(code: ApiErrorCode, detail: string): never {
  throw problemResponse(new ApiError(code, detail), getTraceId())
}

/**
 * The MapsHQ API key on `/v1` (#74), on the framework's key verification
 * (stacksjs/stacks#3555): `.middleware('mapsKey:geocode')` names the scope.
 *
 * The key comes in `X-MapsHQ-Key`. A publishable key may instead be the `key`
 * query parameter, which tile and embed URLs need; a secret key there is
 * refused (`secret_key_in_url`), since URLs end up in logs and referrers.
 * Preflight requests pass, so browsers can ask first.
 */
export default new Middleware({
  name: 'RequireMapsKey',
  // Before throttle (2), so the limit is the key's own budget.
  priority: 1,

  async handle(request) {
    if (request.method === 'OPTIONS')
      return
    const raw = (request as { _middlewareParams?: Record<string, unknown> })._middlewareParams?.mapsKey
    const scopes = typeof raw === 'string' ? raw.split(',').map(s => s.trim()).filter(Boolean) : []
    const header = config.auth.apiKeys?.header ?? 'X-MapsHQ-Key'

    let candidate = request as unknown as Request
    const fromQuery = new URL(request.url).searchParams.get('key')
    if (fromQuery && !request.headers.get(header)) {
      if (fromQuery.startsWith(config.auth.apiKeys?.prefixes?.secret ?? 'mapshq_sk_'))
        refuse('secret_key_in_url', 'Secret keys must be sent in the X-MapsHQ-Key header, never in a URL; rotate this key')
      const headers = new Headers(request.headers)
      headers.set(header, fromQuery)
      candidate = new Request(request.url, { method: request.method, headers })
    }

    const verification = await verifyApiKey(candidate, { scopes })
    if (!verification.ok)
      refuse(FAILURE_CODES[verification.reason], verification.message)
    if (fromQuery && verification.key.kind !== 'publishable')
      refuse('secret_key_in_url', 'Secret keys must be sent in the X-MapsHQ-Key header, never in a URL; rotate this key')

    const projectId = Number(verification.key.ownerId)
    // A key outlives nothing: one whose project is gone is no key at all.
    const teamId = verification.key.ownerType === 'Project' ? await projectTeamId(projectId) : null
    if (teamId === null)
      refuse('invalid_key', 'This key belongs to no project; create a new one')
    const context: MapsKeyContext = { key: verification.key, projectId, teamId, entitlements: await entitlementsFor(teamId) }
    Object.assign(request, { _apiKey: verification.key, _apiKeyOwner: { type: verification.key.ownerType, id: verification.key.ownerId }, _maps: context })
  },
})
