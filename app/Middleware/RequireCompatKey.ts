import { verifyApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { clientAddress, getTraceId, Middleware, rateLimit } from '@stacksjs/router'
import type { ApiErrorCode } from '../Support/ApiError'
import { ApiError, problemResponse } from '../Support/ApiError'
import { isClientToken, verifyClientToken } from '../Support/clientTokens'
import { attachMapsKey, buildMapsKeyContext } from '../Support/mapsKeyContext'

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

const KEYLESS = new Set(['missing', 'unknown', 'revoked', 'expired'])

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

function refuse(code: ApiErrorCode, detail: string): never {
  throw problemResponse(new ApiError(code, detail), getTraceId())
}

/**
 * Compatibility API key middleware (#190 Mapbox, #191 Google):
 * accepts MapsHQ keys and signed client tokens (`mapshq_tok_...`) via
 * `X-MapsHQ-Key`, `Authorization: Bearer`, Mapbox's `access_token`, or
 * Google's `key` query parameter; enforces per-IP refusal budgets, attaches
 * standard `MapsKeyContext`, and aliases Google's `sessiontoken`.
 */
export default new Middleware({
  name: 'RequireCompatKey',
  priority: 1,

  async handle(request) {
    if (request.method === 'OPTIONS')
      return
    const raw = (request as { _middlewareParams?: Record<string, unknown> })._middlewareParams?.compatKey
    const scopes = typeof raw === 'string' && raw ? raw.split(',').map(s => s.trim()).filter(Boolean) : ['geocode']
    const header = config.auth.apiKeys?.header ?? 'X-MapsHQ-Key'

    const url = new URL(request.url)
    const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
    const token = request.headers.get(header)?.trim()
      || bearer
      || url.searchParams.get('access_token')?.trim()
      || url.searchParams.get('key')?.trim()
      || null

    let verifiedKey
    let tokenMeta: { subject?: string, ratePerSecond?: number } | undefined

    if (isClientToken(token)) {
      const check = await verifyClientToken(token!, { scopes, origin: originOf(request as unknown as Request) })
      if (!check.ok) {
        if (KEYLESS.has(check.reason) || check.reason === 'suspended')
          await spendRefusal(request as unknown as Request)
        refuse(FAILURE_CODES[check.reason], check.message)
      }
      verifiedKey = check.key
      if (check.claims.sub || check.claims.rps)
        tokenMeta = { ...(check.claims.sub ? { subject: check.claims.sub } : {}), ...(check.claims.rps ? { ratePerSecond: check.claims.rps } : {}) }
    }
    else {
      let candidate = request as unknown as Request
      if (token && !request.headers.get(header)) {
        const headers = new Headers(request.headers)
        headers.set(header, token)
        candidate = new Request(request.url, { method: request.method, headers })
      }

      const verification = await verifyApiKey(candidate, { scopes })
      if (!verification.ok) {
        if (KEYLESS.has(verification.reason) || verification.reason === 'suspended')
          await spendRefusal(request as unknown as Request)
        refuse(FAILURE_CODES[verification.reason], verification.message)
      }
      verifiedKey = verification.key
    }

    const accepted = await buildMapsKeyContext(verifiedKey, 'api')
    if (!accepted.ok) {
      if (accepted.refusal.reason === 'no_project') {
        await spendRefusal(request as unknown as Request)
        refuse('invalid_key', 'This key belongs to no project; create a new one')
      }
      refuse('team_suspended', accepted.refusal.detail)
    }

    // Alias Google's `sessiontoken` onto `session_token` for MeterUsage session prediction (#191).
    if (!url.searchParams.has('session_token') && url.searchParams.has('sessiontoken')) {
      const params = new URLSearchParams(url.searchParams)
      params.set('session_token', url.searchParams.get('sessiontoken')!)
      ;(request as { _parsedSearchParams?: URLSearchParams })._parsedSearchParams = params
    }

    if (tokenMeta)
      Object.assign(request, { _mapsToken: tokenMeta })
    attachMapsKey(request, accepted.context)
  },
})
