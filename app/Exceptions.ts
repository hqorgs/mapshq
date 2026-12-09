/**
 * Application exception rendering (#66, stacksjs/stacks#3650).
 *
 * Loaded at boot by Stacks (`initializeExceptions()`), so router-level
 * refusals on `/v1/*` — unmatched paths (404), disallowed HTTP methods (405,
 * preserving `Allow`), and oversized request bodies from `.maxBodySize()`
 * (413) — answer in MapsHQ's `application/problem+json` format instead of
 * the framework's generic JSON envelope.
 */

import { Exceptions } from '@stacksjs/error-handling'
import { ApiError, problemResponse } from './Support/ApiError'

type HttpLikeError = Error & {
  status?: number
  statusCode?: number
  allowed?: string[]
  headers?: Record<string, string>
  requestId?: string
}

export function renderV1Exception(error: Error, request?: Request): Response | undefined {
  if (!request)
    return undefined

  let pathname = ''
  try {
    pathname = new URL(request.url).pathname
  }
  catch {
    return undefined
  }

  if (!pathname.startsWith('/v1/') && pathname !== '/v1')
    return undefined

  const err = error as HttpLikeError
  const status = err.status ?? err.statusCode
  const requestId = err.requestId
    ?? (request as Request & { _requestId?: string })._requestId
    ?? undefined

  if (status === 404)
    return problemResponse(new ApiError('not_found', 'Endpoint not found'), requestId)

  if (status === 405) {
    const allow = err.headers?.Allow ?? err.headers?.allow ?? (Array.isArray(err.allowed) && err.allowed.length > 0 ? err.allowed.join(', ') : undefined)
    return problemResponse(
      new ApiError('method_not_allowed', 'HTTP method not allowed for this endpoint', allow ? { headers: { Allow: allow } } : {}),
      requestId,
    )
  }

  if (status === 413)
    return problemResponse(new ApiError('payload_too_large', 'Request body exceeds the maximum allowed size'), requestId)

  return undefined
}

export default function registerExceptions(exceptions: typeof Exceptions = Exceptions): void {
  exceptions.renderable(renderV1Exception)
}
