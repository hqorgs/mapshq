import { verifyApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { clientAddress, getTraceId, Middleware, rateLimit } from '@stacksjs/router'
import type { ApiErrorCode } from '../Support/ApiError'
import { isEdgeReplay } from '../Edge/origin'
import { ApiError, problemResponse } from '../Support/ApiError'
import { isClientToken, verifyClientToken } from '../Support/clientTokens'
import { attachMapsKey, buildMapsKeyContext } from '../Support/mapsKeyContext'

export type { MapsKeyContext } from '../Support/mapsKeyContext'

/** Context attached when an optional-key `/v1` route accepts a keyless public request. */
export interface MapsPublicContext {
  /** Resolved client address used to bucket the hourly free allowance. */
  ip: string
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

/**
 * Whether a browser sent this request (#64). Browsers add `Origin` to every
 * cross-origin request (`null` from a sandboxed frame or a file) and the
 * `Sec-Fetch-*` metadata to everything they send; neither is something a
 * server-side HTTP client adds on its own.
 */
function fromBrowser(request: Request): boolean {
  return request.headers.has('origin') || request.headers.has('sec-fetch-mode')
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
 * A secret key sent by a browser is refused too (`secret_key_in_browser`).
 * Preflight requests pass, so browsers can ask first.
 */
/** Memoize static middleware scope strings (`mapsKey:geocode`, `mapsKey:geocode,optional`, etc.) to avoid per-request splits. */
const parsedParams = new Map<string, { scopes: string[], optional: boolean }>()
const EMPTY_PARAMS = { scopes: [] as string[], optional: false }
function parseMapsKeyParam(raw: unknown): { scopes: string[], optional: boolean } {
  if (typeof raw !== 'string' || !raw)
    return EMPTY_PARAMS
  let parsed = parsedParams.get(raw)
  if (!parsed) {
    const parts = raw.split(',').map(s => s.trim()).filter(Boolean)
    const optional = parts.includes('optional')
    parsed = { scopes: parts.filter(s => s !== 'optional'), optional }
    if (parsedParams.size < 64)
      parsedParams.set(raw, parsed)
  }
  return parsed
}

function publicClientIp(request: Request): string {
  return request.headers.get('cf-connecting-ip')?.trim()
    || clientAddress(request)
    || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || 'unknown'
}

function originOf(request: Request): string | null {
  const origin = request.headers.get('origin')
  if (origin !== null) {
    const normalized = origin.trim().toLowerCase()
    return normalized && normalized !== 'null' ? normalized : null
  }
  const referer = request.headers.get('referer')
  if (!referer)
    return null
  try {
    return new URL(referer).origin.toLowerCase()
  }
  catch {
    return null
  }
}

function rawCredentialOf(request: Request, headerName: string, fromQuery: string | null): string | null {
  const fromHeader = request.headers.get(headerName)?.trim()
  if (fromHeader) return fromHeader
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (bearer) return bearer
  return fromQuery?.trim() || null
}

export default new Middleware({
  name: 'RequireMapsKey',
  // Before throttle (2), so the limit is the key's own budget.
  priority: 1,

  async handle(request) {
    if (request.method === 'OPTIONS')
      return
    const raw = (request as { _middlewareParams?: Record<string, unknown> })._middlewareParams?.mapsKey
    const { scopes, optional } = parseMapsKeyParam(raw)
    const header = config.auth.apiKeys?.header ?? 'X-MapsHQ-Key'
    const secretPrefix = config.auth.apiKeys?.prefixes?.secret ?? 'mapshq_sk_'

    let candidate = request as unknown as Request
    const urlStr = request.url
    const fromQuery = urlStr.includes('key=') ? new URL(urlStr).searchParams.get('key') : null
    if (fromQuery?.startsWith(secretPrefix)) {
      await spendRefusal(request as unknown as Request)
      refuse('secret_key_in_url', 'Secret keys must be sent in the X-MapsHQ-Key header, never in a URL; rotate this key')
    }

    // Signed short-lived client token (`mapshq_tok_...`, minted via POST /v1/tokens).
    const rawCred = rawCredentialOf(request as unknown as Request, header, fromQuery)
    if (isClientToken(rawCred)) {
      const tokenCheck = await verifyClientToken(rawCred!, { scopes, origin: originOf(request as unknown as Request) })
      if (!tokenCheck.ok) {
        if (KEYLESS.has(tokenCheck.reason) || tokenCheck.reason === 'suspended')
          await spendRefusal(request as unknown as Request)
        refuse(FAILURE_CODES[tokenCheck.reason], tokenCheck.message)
      }
      const accepted = await buildMapsKeyContext(tokenCheck.key, 'api')
      if (!accepted.ok) {
        if (accepted.refusal.reason === 'no_project') {
          await spendRefusal(request as unknown as Request)
          refuse('invalid_key', 'This token belongs to no project; create a new key')
        }
        refuse('team_suspended', accepted.refusal.detail)
      }
      if (tokenCheck.claims.sub || tokenCheck.claims.rps) {
        Object.assign(request, {
          _mapsToken: {
            ...(tokenCheck.claims.sub ? { subject: tokenCheck.claims.sub } : {}),
            ...(tokenCheck.claims.rps !== undefined ? { ratePerSecond: tokenCheck.claims.rps } : {}),
          },
        })
      }
      attachMapsKey(request, accepted.context)
      return
    }
    const usedQuery = Boolean(fromQuery && !request.headers.get(header))
    if (usedQuery) {
      const headers = new Headers(request.headers)
      headers.set(header, fromQuery!)
      candidate = new Request(urlStr, { method: request.method, headers })
    }

    const verification = await verifyApiKey(candidate, { scopes })
    if (!verification.ok) {
      // Optional-key routes (e.g. GET /v1/suggest) serve a small free hourly allowance
      // per IP when no key was sent. Any supplied key (invalid, revoked, wrong scope, etc.)
      // and any edge replay still go through normal refusal.
      if (optional && verification.reason === 'missing' && config.mapshq.suggest.public.enabled && !isEdgeReplay(request as unknown as Request)) {
        Object.assign(request, { _mapsPublic: { ip: publicClientIp(request as unknown as Request) } satisfies MapsPublicContext })
        return
      }
      if (KEYLESS.has(verification.reason) || verification.reason === 'suspended')
        await spendRefusal(request as unknown as Request)
      refuse(FAILURE_CODES[verification.reason], verification.message)
    }
    if (usedQuery && verification.key.kind !== 'publishable') {
      await spendRefusal(request as unknown as Request)
      refuse('secret_key_in_url', 'Secret keys must be sent in the X-MapsHQ-Key header, never in a URL; rotate this key')
    }
    // A secret key in a page is readable by anyone who opens it: refuse it,
    // so the mistake shows in development rather than as a leaked key (#64).
    if (verification.key.kind !== 'publishable' && fromBrowser(request as unknown as Request)) {
      await spendRefusal(request as unknown as Request)
      refuse('secret_key_in_browser', 'Secret keys must not be used from a browser, where anyone can read them: rotate this key, and call MapsHQ from the browser with a publishable key restricted to your origins')
    }

    const accepted = await buildMapsKeyContext(verification.key, 'api')
    if (!accepted.ok) {
      // A key outlives nothing: one whose project is gone is no key at all.
      if (accepted.refusal.reason === 'no_project') {
        await spendRefusal(request as unknown as Request)
        refuse('invalid_key', 'This key belongs to no project; create a new one')
      }
      refuse('team_suspended', accepted.refusal.detail)
    }
    attachMapsKey(request, accepted.context)
  },
})
