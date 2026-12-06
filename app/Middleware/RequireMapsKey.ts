import type { ApiKeyRecord } from '@stacksjs/auth'
import { verifyApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { clientAddress, getTraceId, Middleware, rateLimit } from '@stacksjs/router'
import type { ApiErrorCode } from '../Support/ApiError'
import type { MapsEntitlements } from '../Billing/entitlements'
import { entitlementsFor } from '../Billing/entitlements'
import { isKeyThrottled } from '../Security/abuse'
import { ApiError, problemResponse } from '../Support/ApiError'
import { projectTeamId } from '../Support/projects'
import { teamSuspension } from '../Support/suspension'

/** The verified key, its project and team, and the team's plan: for actions, the limiter, metering (#75) and logging. */
export interface MapsKeyContext {
  key: ApiKeyRecord
  projectId: number
  teamId: number
  entitlements: MapsEntitlements
  /** The key's limit is tightened after enumeration was detected (#67, app/Security/abuse.ts). */
  throttled: boolean
}

const FAILURE_CODES = {
  missing: 'missing_key',
  unknown: 'invalid_key',
  revoked: 'invalid_key',
  expired: 'invalid_key',
  origin: 'origin_not_allowed',
  scope: 'scope_not_allowed',
  ip: 'ip_not_allowed',
  suspended: 'key_suspended',
} as const

/** Refusals that mean "no usable key": these spend the client address's own, smaller budget. */
const KEYLESS = new Set(['missing', 'unknown', 'revoked', 'expired'])

/**
 * Spend one of the address's `keys.refusedPerMinute` refusals (config/mapshq.ts),
 * counted in the shared rate-limit store, and answer `rate_limited` once they
 * are gone. A client without a working key gets no per-key budget to spend,
 * so without this it could probe keys or load the key check without limit.
 */
async function spendRefusal(request: Request): Promise<void> {
  try {
    await rateLimit('v1-refused-key', config.mapshq.keys.refusedPerMinute, { identity: `ip:${clientAddress(request) ?? 'unknown'}` }).per('minute')
  }
  catch (error) {
    const limited = error as { status?: number, details?: { retryAfter?: number } }
    if (limited.status !== 429)
      throw error
    const retryAfter = Math.max(1, Math.ceil(Number(limited.details?.retryAfter ?? 60)))
    throw problemResponse(new ApiError('rate_limited', 'Too many requests without a valid API key from this address', { retryAfter }), getTraceId())
  }
}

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
/** Memoize static middleware scope strings (`mapsKey:geocode`, etc.) to avoid per-request splits. */
const parsedScopes = new Map<string, string[]>()
const EMPTY_SCOPES: string[] = []
function parseScopes(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw)
    return EMPTY_SCOPES
  let scopes = parsedScopes.get(raw)
  if (!scopes) {
    scopes = raw.split(',').map(s => s.trim()).filter(Boolean)
    if (parsedScopes.size < 64)
      parsedScopes.set(raw, scopes)
  }
  return scopes
}

export default new Middleware({
  name: 'RequireMapsKey',
  // Before throttle (2), so the limit is the key's own budget.
  priority: 1,

  async handle(request) {
    if (request.method === 'OPTIONS')
      return
    const raw = (request as { _middlewareParams?: Record<string, unknown> })._middlewareParams?.mapsKey
    const scopes = parseScopes(raw)
    const header = config.auth.apiKeys?.header ?? 'X-MapsHQ-Key'

    let candidate = request as unknown as Request
    const urlStr = request.url
    const fromQuery = urlStr.includes('?') && urlStr.includes('key=')
      ? new URL(urlStr).searchParams.get('key')
      : null
    if (fromQuery && !request.headers.get(header)) {
      if (fromQuery.startsWith(config.auth.apiKeys?.prefixes?.secret ?? 'mapshq_sk_'))
        refuse('secret_key_in_url', 'Secret keys must be sent in the X-MapsHQ-Key header, never in a URL; rotate this key')
      const headers = new Headers(request.headers)
      headers.set(header, fromQuery)
      candidate = new Request(urlStr, { method: request.method, headers })
    }

    const verification = await verifyApiKey(candidate, { scopes })
    if (!verification.ok) {
      if (KEYLESS.has(verification.reason))
        await spendRefusal(request as unknown as Request)
      refuse(FAILURE_CODES[verification.reason], verification.message)
    }
    if (fromQuery && verification.key.kind !== 'publishable')
      refuse('secret_key_in_url', 'Secret keys must be sent in the X-MapsHQ-Key header, never in a URL; rotate this key')

    const projectId = Number(verification.key.ownerId)
    // A key outlives nothing: one whose project is gone is no key at all.
    const teamId = verification.key.ownerType === 'Project' ? await projectTeamId(projectId) : null
    if (teamId === null) {
      await spendRefusal(request as unknown as Request)
      refuse('invalid_key', 'This key belongs to no project; create a new one')
    }
    const suspension = await teamSuspension(teamId)
    if (suspension)
      refuse('team_suspended', suspension.reason)
    const [entitlements, throttled] = await Promise.all([entitlementsFor(teamId), isKeyThrottled(verification.key.id)])
    const context: MapsKeyContext = { key: verification.key, projectId, teamId, entitlements, throttled }
    Object.assign(request, { _apiKey: verification.key, _apiKeyOwner: { type: verification.key.ownerType, id: verification.key.ownerId }, _maps: context })
  },
})
