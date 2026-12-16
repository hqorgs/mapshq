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
 *
 * An `internal_error` hides its cause from the caller, so `toApiError` hands
 * the cause to the framework's `report()`: logged at error level with its
 * stack, under the request id the body carries. Without it a 500 left nothing
 * to find (the coverage API's in production did not).
 */

import { config } from '@stacksjs/config'
import { report } from '@stacksjs/logging'
import { IndexTimeoutError, IndexUnavailableError } from '../Search/StreetIndex'

export const API_ERRORS = {
  invalid_parameter: { status: 400, title: 'Invalid parameter' },
  missing_key: { status: 401, title: 'API key required' },
  invalid_key: { status: 401, title: 'Invalid API key' },
  origin_not_allowed: { status: 403, title: 'Origin not allowed for this key' },
  scope_not_allowed: { status: 403, title: 'Key scope does not allow this endpoint' },
  secret_key_in_url: { status: 403, title: 'Secret keys must not be sent in the URL' },
  secret_key_in_browser: { status: 403, title: 'Secret keys must not be used from a browser' },
  ip_not_allowed: { status: 403, title: 'Address not allowed for this key' },
  key_suspended: { status: 403, title: 'API key suspended' },
  team_suspended: { status: 403, title: 'Account suspended' },
  plan_not_entitled: { status: 403, title: 'Plan does not include this feature' },
  region_mismatch: { status: 403, title: 'Request sent to wrong regional endpoint' },
  not_found: { status: 404, title: 'Not found' },
  method_not_allowed: { status: 405, title: 'Method not allowed' },
  conflict: { status: 409, title: 'Conflict' },
  gone: { status: 410, title: 'Gone' },
  payload_too_large: { status: 413, title: 'Payload too large' },
  unprocessable: { status: 422, title: 'Unprocessable input' },
  reserved_address: { status: 422, title: 'Address is not on the public internet' },
  rate_limited: { status: 429, title: 'Too many requests' },
  quota_exceeded: { status: 429, title: 'Quota exceeded' },
  spend_cap_reached: { status: 429, title: 'Monthly spend cap reached' },
  internal_error: { status: 500, title: 'Internal error' },
  unavailable: { status: 503, title: 'Service unavailable' },
} as const

export type ApiErrorCode = keyof typeof API_ERRORS

export interface ApiErrorOptions {
  /** The request parameter at fault, for `invalid_parameter`. */
  param?: string
  /** For keyless public limits and entitlements: where to sign up for an API key. */
  signupUrl?: string
  /** For `quota_exceeded`, `plan_not_entitled`, and public limits: where to upgrade. */
  upgradeUrl?: string
  /** Seconds until a retry may succeed (`Retry-After`), for 429 and 503. */
  retryAfter?: number
  /** For `quota_exceeded`: when the allowance renews (`reset_at`). */
  resetAt?: Date
  /** Extra response headers, such as `X-HQ-Usage` on a quota refusal. */
  headers?: Record<string, string>
}

export class ApiError extends Error {
  readonly code: ApiErrorCode
  readonly status: number
  readonly param?: string
  readonly signupUrl?: string
  readonly upgradeUrl?: string
  readonly retryAfter?: number
  readonly resetAt?: Date
  readonly headers?: Record<string, string>

  constructor(code: ApiErrorCode, detail?: string, options: ApiErrorOptions = {}) {
    super(detail ?? API_ERRORS[code].title)
    this.name = 'ApiError'
    this.code = code
    this.status = API_ERRORS[code].status
    if (options.param) this.param = options.param
    if (options.signupUrl) this.signupUrl = options.signupUrl
    if (options.upgradeUrl) this.upgradeUrl = options.upgradeUrl
    if (options.retryAfter !== undefined) this.retryAfter = options.retryAfter
    if (options.resetAt) this.resetAt = options.resetAt
    if (options.headers) this.headers = options.headers
  }
}

/** `invalid_parameter` naming the parameter. */
export function invalidParameter(param: string, detail: string): ApiError {
  return new ApiError('invalid_parameter', detail, { param })
}

/** Errors already reported, so mapping one twice (a caller's, then problemResponse's) logs it once. */
const reported = new WeakSet<object>()

/** Log what an `internal_error` stands for: the unexpected throw, or an `internal_error` raised on purpose. */
function reportInternal(cause: unknown): void {
  if (typeof cause === 'object' && cause !== null) {
    if (reported.has(cause))
      return
    reported.add(cause)
  }
  // status 500: a 4xx `HttpError` that reached here still became a 500, which is a fault of ours.
  report(cause, { status: 500, label: '[api] internal_error' })
}

/** Map any thrown value into the catalogue, in one place. */
export function toApiError(thrown: unknown): ApiError {
  if (thrown instanceof ApiError) {
    if (thrown.code === 'internal_error')
      reportInternal(thrown)
    return thrown
  }
  if (thrown instanceof IndexUnavailableError)
    return new ApiError('unavailable', 'No search index release is loaded', { retryAfter: 30 })
  if (thrown instanceof IndexTimeoutError)
    return new ApiError('unavailable', 'Search did not answer in time', { retryAfter: 1 })
  reportInternal(thrown)
  const mapped = new ApiError('internal_error', 'The request could not be completed')
  reported.add(mapped)
  return mapped
}

export interface ProblemBody {
  type: string
  title: string
  status: number
  code: ApiErrorCode
  detail: string
  request_id?: string
  param?: string
  signup_url?: string
  upgrade_url?: string
  /** ISO 8601: when a spent allowance renews. */
  reset_at?: string
  /** On a 5xx: the public status page, where an outage is reported (#106). */
  status_url?: string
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
    ...(error.signupUrl ? { signup_url: error.signupUrl } : {}),
    ...(error.upgradeUrl ? { upgrade_url: error.upgradeUrl } : {}),
    ...(error.resetAt ? { reset_at: error.resetAt.toISOString() } : {}),
    ...(error.status >= 500 && config.mapshq?.statusUrl ? { status_url: config.mapshq.statusUrl } : {}),
  }
}

/** The response for any failure: maps it, then renders `application/problem+json`. */
export function problemResponse(thrown: unknown, requestId?: string): Response {
  const error = toApiError(thrown)
  const headers = new Headers({ 'Content-Type': 'application/problem+json', 'Cache-Control': 'no-store' })
  if (error.retryAfter !== undefined)
    headers.set('Retry-After', String(error.retryAfter))
  for (const [name, value] of Object.entries(error.headers ?? {}))
    headers.set(name, value)
  return new Response(JSON.stringify(problemBody(error, requestId)), { status: error.status, headers })
}

/**
 * A framework validation failure (an action's `validations`) as the catalogue
 * renders it: `invalid_parameter` naming the first failing parameter. Pass it
 * as an action's `validationResponse` so /v1 never answers in another shape.
 */
export function validationProblem(errors: Record<string, string[]>, requestId?: string): Response {
  const [param, messages] = Object.entries(errors)[0] ?? ['request', ['The request is not valid']]
  return problemResponse(invalidParameter(param, messages[0] ?? `${param} is not valid`), requestId)
}

/** The JSON schema of a problem body, for OpenAPI. */
export const PROBLEM_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['type', 'title', 'status', 'code'],
  properties: {
    type: { type: 'string', format: 'uri' },
    title: { type: 'string' },
    status: { type: 'integer' },
    code: { type: 'string', enum: Object.keys(API_ERRORS) },
    detail: { type: 'string' },
    request_id: { type: 'string' },
    param: { type: 'string' },
    signup_url: { type: 'string', format: 'uri' },
    upgrade_url: { type: 'string', format: 'uri' },
    reset_at: { type: 'string', format: 'date-time' },
    status_url: { type: 'string', format: 'uri' },
  },
}

/** Error responses every /v1 search endpoint can give, for an action's `responses`. */
export function problemResponses(...codes: ApiErrorCode[]): Record<number, { description: string, schema: Record<string, unknown>, contentType: string }> {
  const out: Record<number, { description: string, schema: Record<string, unknown>, contentType: string }> = {}
  for (const code of codes) {
    const { status, title } = API_ERRORS[code]
    const prev = out[status]
    out[status] = { description: prev ? `${prev.description}; ${code}` : `${title} (${code})`, schema: PROBLEM_SCHEMA, contentType: 'application/problem+json' }
  }
  return out
}
