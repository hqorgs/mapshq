/**
 * The codes a `/v1` refusal carries (#63), each with its status and title.
 * On their own because `config/server.ts` reads them too: each code's `type`
 * URL redirects to its section of the errors page (#259).
 */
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

/** The path of a code's `type` URL: `https://mapshq.org/errors/<code>`. */
export function errorPath(code: ApiErrorCode): string {
  return `/errors/${code}`
}

/** Where that path leads: the code's section in docs/api/errors.md. */
export function errorDocs(code: ApiErrorCode): string {
  return `/docs/api/errors#${code.replaceAll('_', '-')}`
}

/** Every `type` URL's redirect. Temporary, so the docs can move without a browser holding on to the old address. */
export function errorRedirects(): Record<string, { to: string, status: 302 }> {
  return Object.fromEntries((Object.keys(API_ERRORS) as ApiErrorCode[]).map(code => [errorPath(code), { to: errorDocs(code), status: 302 as const }]))
}
