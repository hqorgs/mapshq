import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { mintClientToken } from '../../Support/clientTokens'

/**
 * `POST /v1/tokens`: mint a short-lived HMAC-signed client token from a secret
 * API key, scoped to client-safe scopes (`geocode`, `tiles`, `routing`) for
 * mobile apps and embedded widgets.
 */
export default new Action({
  name: 'CreateClientTokenAction',
  description: 'Mint a short-lived scoped client token from a secret API key',
  method: 'POST',

  responses: {
    201: { description: 'Minted token: `{ token, expires_at, expires_in, scopes, origins?, subject? }`' },
    ...problemResponses('invalid_parameter', 'scope_not_allowed', 'unprocessable', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      let body: Record<string, unknown> = {}
      const contentType = (request.headers.get('content-type') ?? '').toLowerCase()
      if (contentType.includes('application/json')) {
        try {
          const parsed = await request.json()
          if (parsed !== null && parsed !== undefined) {
            if (typeof parsed !== 'object' || Array.isArray(parsed))
              throw new ApiError('unprocessable', 'Request body must be a JSON object')
            body = parsed as Record<string, unknown>
          }
        }
        catch (err) {
          if (err instanceof ApiError) throw err
          throw new ApiError('invalid_parameter', 'Request body must be valid JSON')
        }
      }

      let scopes: string[] | undefined
      if (body.scopes !== undefined) {
        if (!Array.isArray(body.scopes))
          throw invalidParameter('scopes', 'scopes must be an array of scope strings')
        scopes = body.scopes.map(String)
      }

      let origins: string[] | undefined
      if (body.origins !== undefined) {
        if (!Array.isArray(body.origins))
          throw invalidParameter('origins', 'origins must be an array of origin strings')
        origins = body.origins.map(String)
      }

      const ttlSeconds = body.ttl_seconds !== undefined ? Number(body.ttl_seconds) : undefined
      const subject = typeof body.subject === 'string' ? body.subject : undefined
      const ratePerSecond = body.rate_per_second !== undefined ? Number(body.rate_per_second) : undefined

      const minted = mintClientToken(maps.key, {
        ...(scopes ? { scopes } : {}),
        ...(ttlSeconds !== undefined ? { ttlSeconds } : {}),
        ...(origins ? { origins } : {}),
        ...(subject !== undefined ? { subject } : {}),
        ...(ratePerSecond !== undefined ? { ratePerSecond } : {}),
      })

      return new Response(JSON.stringify({
        token: minted.token,
        expires_at: minted.expiresAt,
        expires_in: minted.expiresIn,
        scopes: minted.scopes,
        ...(minted.origins ? { origins: minted.origins } : {}),
        ...(minted.subject ? { subject: minted.subject } : {}),
        ...(minted.ratePerSecond !== undefined ? { rate_per_second: minted.ratePerSecond } : {}),
      }), {
        status: 201,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
