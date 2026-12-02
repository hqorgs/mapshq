/**
 * The `/v1` error model (#63, ADR 0004 "Errors").
 *
 * Every refusal is an `ApiError` with a stable `code` from the catalogue
 * below, rendered once by `problemResponse` as `application/problem+json`.
 * `toApiError` is the single place other failures are mapped into it: the
 * engine's `IndexUnavailableError` becomes `unavailable`, and anything not
 * recognised becomes a bare `internal_error` whose body says nothing about
 * the cause (no stack, no engine detail, no other account's data).
 *
 * The request id comes from the framework (`request._requestId`, which
 * also accepts a well-formed client `X-Request-Id`), so the body's
 * `request_id` matches the response header and the log lines.
 */

import { IndexUnavailableError } from '../Search/StreetIndex'

export const API_ERRORS = {
  invalid_parameter: { status: 400, title: 'Invalid parameter' },
  missing_key: { status: 401, title: 'API key required' },
  invalid_key: { status: 401, title: 'Invalid API key' },
  origin_not_allowed: { status: 403, title: 'Origin not allowed for this key' },
  scope_not_allowed: { status: 403, title: 'Key scope does not allow this endpoint' },
  secret_key_in_url: { status: 403, title: 'Secret keys must not be sent in the URL' },
  not_found: { status: 404, title: 'Not found' },
  gone: { status: 410, title: 'Gone' },
  unprocessable: { status: 422, title: 'Unprocessable input' },
  rate_limited: { status: 429, title: 'Too many requests' },
  quota_exceeded: { status: 429, title: 'Quota exceeded' },
  internal_error: { status: 500, title: 'Internal error' },
  unavailable: { status: 503, title: 'Service unavailable' },
} as const

export type ApiErrorCode = keyof typeof API_ERRORS

export interface ApiErrorOptions {
  /** The request parameter at fault, for `invalid_parameter`. */
  param?: string
  /** For `quota_exceeded`: where to upgrade. */
  upgradeUrl?: string
  /** Seconds until a retry may succeed (`Retry-After`), for 429 and 503. */
  retryAfter?: number
}

export class ApiError extends Error {
  readonly code: ApiErrorCode
  readonly status: number
  readonly param?: string
  readonly upgradeUrl?: string
  readonly retryAfter?: number

  constructor(code: ApiErrorCode, detail?: string, options: ApiErrorOptions = {}) {
    super(detail ?? API_ERRORS[code].title)
    this.name = 'ApiError'
    this.code = code
    this.status = API_ERRORS[code].status
    if (options.param) this.param = options.param
    if (options.upgradeUrl) this.upgradeUrl = options.upgradeUrl
    if (options.retryAfter !== undefined) this.retryAfter = options.retryAfter
  }
}

/** `invalid_parameter` naming the parameter. */
export function invalidParameter(param: string, detail: string): ApiError {
  return new ApiError('invalid_parameter', detail, { param })
}

/** Map any thrown value into the catalogue, in one place. */
export function toApiError(thrown: unknown): ApiError {
  if (thrown instanceof ApiError)
    return thrown
  if (thrown instanceof IndexUnavailableError)
    return new ApiError('unavailable', 'No search index release is loaded', { retryAfter: 30 })
  return new ApiError('internal_error', 'The request could not be completed')
}

export interface ProblemBody {
  type: string
  title: string
  status: number
  code: ApiErrorCode
  detail: string
  request_id?: string
  param?: string
  upgrade_url?: string
}

export function problemBody(error: ApiError, requestId?: string): ProblemBody {
  return {
    type: `https://mapshq.org/errors/${error.code}`,
    title: API_ERRORS[error.code].title,
    status: error.status,
    code: error.code,
    detail: error.message,
    ...(requestId ? { request_id: requestId } : {}),
    ...(error.param ? { param: error.param } : {}),
    ...(error.upgradeUrl ? { upgrade_url: error.upgradeUrl } : {}),
  }
}

/** The response for any failure: maps it, then renders `application/problem+json`. */
export function problemResponse(thrown: unknown, requestId?: string): Response {
  const error = toApiError(thrown)
  const headers = new Headers({ 'Content-Type': 'application/problem+json', 'Cache-Control': 'no-store' })
  if (error.retryAfter !== undefined)
    headers.set('Retry-After', String(error.retryAfter))
  return new Response(JSON.stringify(problemBody(error, requestId)), { status: error.status, headers })
}
