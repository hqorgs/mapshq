import { verifyApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { getTraceId, Middleware } from '@stacksjs/router'
import type { ApiErrorCode } from '../Support/ApiError'
import { ApiError, problemResponse } from '../Support/ApiError'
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

function refuse(code: ApiErrorCode, detail: string): never {
  throw problemResponse(new ApiError(code, detail), getTraceId())
}

/**
 * Compatibility API key middleware (#190 Mapbox, #191 Google):
 * accepts MapsHQ keys via `X-MapsHQ-Key`, Mapbox's `access_token`, or Google's
 * `key` query parameter, attaches the standard `MapsKeyContext` so metering,
 * sessions, and throttling work identically to `/v1`, and aliases Google's
 * `sessiontoken` to `session_token` for session billing.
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
    const token = request.headers.get(header)
      || url.searchParams.get('access_token')
      || url.searchParams.get('key')

    let candidate = request as unknown as Request
    if (token && !request.headers.get(header)) {
      const headers = new Headers(request.headers)
      headers.set(header, token)
      candidate = new Request(request.url, { method: request.method, headers })
    }

    const verification = await verifyApiKey(candidate, { scopes })
    if (!verification.ok)
      refuse(FAILURE_CODES[verification.reason], verification.message)

    const accepted = await buildMapsKeyContext(verification.key, 'api')
    if (!accepted.ok) {
      if (accepted.refusal.reason === 'no_project')
        refuse('invalid_key', 'This key belongs to no project; create a new one')
      refuse('team_suspended', accepted.refusal.detail)
    }

    // Alias Google's `sessiontoken` onto `session_token` for MeterUsage session prediction (#191).
    if (!url.searchParams.has('session_token') && url.searchParams.has('sessiontoken')) {
      const params = new URLSearchParams(url.searchParams)
      params.set('session_token', url.searchParams.get('sessiontoken')!)
      ;(request as { _parsedSearchParams?: URLSearchParams })._parsedSearchParams = params
    }

    attachMapsKey(request, accepted.context)
  },
})
