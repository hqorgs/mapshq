/* eslint-disable */
/**
 * MapsHQ API client, generated from OpenAPI.
 * Do not edit; run buddy generate:openapi.
 * No imports or dependencies.
 */


export type ApiResult<T> =
  | { ok: true, status: number, data: T, headers: Headers }
  | { ok: false, status: number, error: unknown, headers: Headers }

export interface ClientConfig {
  baseUrl: string
  token?: string
  headers?: Record<string, string>
  fetch?: typeof fetch
}
export interface RequestOptions {
  signal?: AbortSignal
  headers?: Record<string, string>
  /** Select one of the operation's declared request media types. */
  contentType?: string
}
interface Parameter {
  name: string
  in: string
  required: boolean
  group?: string
  style?: string
  explode?: boolean
}
interface BodyDescription { required: boolean, content: string[] }

function parameterValue(input: Record<string, unknown>, parameter: Parameter): unknown {
  const fields = parameter.group ? input[parameter.group] : input
  if (parameter.in === 'header' && fields && typeof fields === 'object') {
    const entries = Object.entries(fields).filter(([key]) => key.toLowerCase() === parameter.name.toLowerCase())
    return entries.at(-1)?.[1]
  }
  return fields && typeof fields === 'object' && Object.hasOwn(fields, parameter.name)
    ? (fields as Record<string, unknown>)[parameter.name] : undefined
}
function scalar(value: unknown): string {
  if (typeof value === 'object' && value !== null) throw new TypeError('Nested parameter values require an explicit supported serialization')
  return String(value)
}
function queryParameter(url: URL, parameter: Parameter, value: unknown): void {
  const style = parameter.style ?? 'form'
  const explode = parameter.explode ?? style === 'form'
  if (style === 'deepObject') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('deepObject requires an object')
    for (const [key, item] of Object.entries(value)) url.searchParams.append(parameter.name + '[' + key + ']', scalar(item))
  }
  else if (Array.isArray(value)) {
    if (style === 'form' && explode) {
      for (const item of value) url.searchParams.append(parameter.name, scalar(item))
    }
    else url.searchParams.append(parameter.name, value.map(scalar).join(style === 'spaceDelimited' ? ' ' : style === 'pipeDelimited' ? '|' : ','))
  }
  else if (value && typeof value === 'object') {
    if (style !== 'form') throw new TypeError('Object queries require form or deepObject style')
    if (explode) for (const [key, item] of Object.entries(value)) url.searchParams.append(key, scalar(item))
    else url.searchParams.append(parameter.name, Object.entries(value).flatMap(([key, item]) => [key, scalar(item)]).join(','))
  }
  else url.searchParams.append(parameter.name, scalar(value))
}
function simpleParameter(value: unknown, explode: boolean, encode: (value: string) => string): string {
  if (Array.isArray(value)) return value.map(item => encode(scalar(item))).join(',')
  if (value && typeof value === 'object') return Object.entries(value).map(([key, item]) => encode(key) + (explode ? '=' : ',') + encode(scalar(item))).join(',')
  return encode(scalar(value))
}
function buildUrl(config: ClientConfig, route: string, input: Record<string, unknown>, parameters: Parameter[], headers: Headers): string {
  const path = new Map<string, string>()
  for (const parameter of parameters) {
    const value = parameterValue(input, parameter)
    if (value === undefined || value === null) {
      if (parameter.required) throw new TypeError('Missing required ' + parameter.in + ' parameter: ' + parameter.name)
      continue
    }
    if (parameter.in === 'path') {
      const segment = simpleParameter(value, parameter.explode ?? false, encodeURIComponent)
      if (segment === '.' || segment === '..') throw new TypeError('Dot-only path parameters are not allowed')
      path.set(parameter.name, segment)
    }
    else if (parameter.in === 'header') headers.set(parameter.name, simpleParameter(value, parameter.explode ?? false, value => value))
  }
  const filled = route.replace(/\{([^{}]+)\}/g, (_, key: string) => {
    const value = path.get(key)
    if (value === undefined) throw new TypeError('Missing path parameter: ' + key)
    return value
  })
  const url = new URL(filled.replace(/^\/+/, ''), config.baseUrl.endsWith('/') ? config.baseUrl : config.baseUrl + '/')
  for (const parameter of parameters) {
    const value = parameterValue(input, parameter)
    if (parameter.in === 'query' && value !== undefined && value !== null) queryParameter(url, parameter, value)
  }
  return url.toString()
}
function isJson(type: string): boolean { return type === 'application/json' || type.endsWith('+json') }
function mediaType(type: string): string { return type.split(';')[0]!.trim().toLowerCase() }
function requestBody(value: unknown, description: BodyDescription | null, headers: Headers, options?: RequestOptions): BodyInit | undefined {
  if (!description) return undefined
  if (value === undefined) {
    if (description.required) throw new TypeError('Missing required request body')
    return undefined
  }
  const declared = description.content
  const selected = options?.contentType ?? headers.get('content-type') ?? declared.find(isJson) ?? declared[0]
  if (!selected || !declared.some(type => mediaType(type) === mediaType(selected))) throw new TypeError('Request media type is not declared by this operation')
  const type = mediaType(selected)
  headers.set('content-type', selected)
  if (isJson(type)) return JSON.stringify(value)
  if (type === 'application/x-www-form-urlencoded' || type === 'multipart/form-data') {
    if (type === 'multipart/form-data' && value instanceof FormData) { headers.delete('content-type'); return value }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Form bodies require an object')
    if (type === 'application/x-www-form-urlencoded') {
      const form = new URLSearchParams()
      for (const [name, field] of Object.entries(value)) {
        for (const item of Array.isArray(field) ? field : [field]) if (item != null) form.append(name, scalar(item))
      }
      return form.toString()
    }
    const form = new FormData()
    for (const [name, field] of Object.entries(value)) {
      for (const item of Array.isArray(field) ? field : [field]) {
        if (item == null) continue
        form.append(name, item instanceof Blob ? item : typeof item === 'object' ? JSON.stringify(item) : String(item))
      }
    }
    headers.delete('content-type')
    return form
  }
  if (value instanceof Blob || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return value as BodyInit
  if (typeof value === 'string') return value
  throw new TypeError('Non-JSON request bodies require text or binary data')
}
async function request<T>(config: ClientConfig, method: string, route: string, input: Record<string, unknown>, parameters: Parameter[], description: BodyDescription | null, accept: string, binary: string[], options?: RequestOptions): Promise<ApiResult<T>> {
  const headers = new Headers({ Accept: accept })
  for (const [name, value] of Object.entries(config.headers ?? {})) headers.set(name, value)
  if (config.token) headers.set('authorization', 'Bearer ' + config.token)
  for (const [name, value] of Object.entries(options?.headers ?? {})) headers.set(name, value)
  const url = buildUrl(config, route, input, parameters, headers)
  const body = requestBody(input.body, description, headers, options)
  const response = await (config.fetch ?? fetch)(url, { method, headers, body, signal: options?.signal })
  const type = mediaType(response.headers.get('content-type') ?? '')
  let parsed: unknown
  if (method === 'HEAD' || response.status === 204 || response.status === 205) parsed = null
  else if (binary.includes(type)) parsed = await response.blob()
  else {
    const text = await response.text()
    // Keep malformed JSON available as evidence, without parsing other media as JSON.
    if (!text.length) parsed = type.startsWith('text/') ? '' : null
    else if (isJson(type)) { try { parsed = JSON.parse(text) } catch { parsed = text } }
    else parsed = text
  }
  return response.ok
    ? { ok: true, status: response.status, data: parsed as T, headers: response.headers }
    : { ok: false, status: response.status, error: parsed, headers: response.headers }
}

export interface components {
  schemas: {
    "Team": { "id": number; "uuid": string; "name"?: string; "description"?: string; "member_count"?: number; "status"?: string; "terms_version"?: string; "terms_accepted_at"?: string; "suspended_at"?: string; "suspension_reason"?: string; "usage_warnings"?: boolean; "require_two_factor"?: boolean; "default_project_id"?: number; "parent_team_id"?: number; "spend_cap_cents"?: number; "cap_behavior"?: string; "spend_alert_thresholds"?: string; "subaccount_quota"?: number; "subaccount_rate_per_second"?: number; "first_request_at"?: string; "created_at"?: string; "updated_at"?: string }
    "TeamInvitation": { "id": number; "uuid": string; "team_id": number; "email": string; "role": "admin" | "billing" | "member" | "viewer"; "invited_by_user_id"?: number; "accepted_by_user_id"?: number; "status": "pending" | "accepted" | "revoked" | "expired"; "delivery_status": "pending" | "sent" | "failed"; "expires_at": string; "delivered_at"?: string; "accepted_at"?: string; "created_at"?: string; "updated_at"?: string }
    "TeamMember": { "id": number; "uuid": string; "team_id": number; "user_id": number; "role": "owner" | "admin" | "billing" | "member" | "viewer"; "status": "active" | "suspended"; "created_at"?: string; "updated_at"?: string }
    "User": { "id": number; "uuid": string; "name"?: string; "email"?: string; "avatar"?: string; "email_undeliverable_at"?: string; "email_undeliverable_reason"?: "bounce" | "complaint" | "manual"; "created_at"?: string; "updated_at"?: string }
  }
  requestSchemas: {
    "Team": { "id": number; "uuid": string; "name"?: string; "description"?: string; "member_count"?: number; "status"?: string; "terms_version"?: string; "terms_accepted_at"?: string; "suspended_at"?: string; "suspension_reason"?: string; "usage_warnings"?: boolean; "require_two_factor"?: boolean; "default_project_id"?: number; "parent_team_id"?: number; "spend_cap_cents"?: number; "cap_behavior"?: string; "spend_alert_thresholds"?: string; "subaccount_quota"?: number; "subaccount_rate_per_second"?: number; "first_request_at"?: string; "created_at"?: string; "updated_at"?: string }
    "TeamInvitation": { "id": number; "uuid": string; "team_id": number; "email": string; "role": "admin" | "billing" | "member" | "viewer"; "invited_by_user_id"?: number; "accepted_by_user_id"?: number; "status": "pending" | "accepted" | "revoked" | "expired"; "delivery_status": "pending" | "sent" | "failed"; "expires_at": string; "delivered_at"?: string; "accepted_at"?: string; "created_at"?: string; "updated_at"?: string }
    "TeamMember": { "id": number; "uuid": string; "team_id": number; "user_id": number; "role": "owner" | "admin" | "billing" | "member" | "viewer"; "status": "active" | "suspended"; "created_at"?: string; "updated_at"?: string }
    "User": { "id": number; "uuid": string; "name"?: string; "email"?: string; "avatar"?: string; "email_undeliverable_at"?: string; "email_undeliverable_reason"?: "bounce" | "complaint" | "manual"; "created_at"?: string; "updated_at"?: string }
  }
}

export function createClient(config: ClientConfig) {
  return {
    config,
  /**
   * GET /.well-known/jwks.json
   */
  getWellKnownJwksJson(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/.well-known/jwks.json", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /.well-known/oauth-authorization-server
   */
  getWellKnownOauthAuthorizationServer(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/.well-known/oauth-authorization-server", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /.well-known/openid-configuration
   */
  getWellKnownOpenidConfiguration(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/.well-known/openid-configuration", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /_stacks/email/unsubscribe/{token}
   */
  getStacksEmailUnsubscribeToken(input: { "token": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/_stacks/email/unsubscribe/{token}", input ?? {}, [{"name":"token","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /_stacks/email/unsubscribe/{token}
   */
  postStacksEmailUnsubscribeToken(input: { "token": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/_stacks/email/unsubscribe/{token}", input ?? {}, [{"name":"token","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /_stacks/mail/preview
   */
  getStacksMailPreview(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/_stacks/mail/preview", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /_stacks/mail/preview/{name}
   */
  getStacksMailPreviewName(input: { "name": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/_stacks/mail/preview/{name}", input ?? {}, [{"name":"name","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /_stacks/mail/preview/{name}/raw
   */
  getStacksMailPreviewNameRaw(input: { "name": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/_stacks/mail/preview/{name}/raw", input ?? {}, [{"name":"name","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /ai/ask
   */
  postAiAsk(input: { body: { "question": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/ai/ask", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /ai/complete
   */
  postAiComplete(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/ai/complete", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /ai/summary
   */
  postAiSummary(input: { body: { "text": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/ai/summary", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/account/notifications
   */
  getAccountNotifications(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/account/notifications", {}, [], null, "application/json", [], options)
  },

  /**
   * PUT /api/account/notifications
   */
  putAccountNotifications(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PUT", "/api/account/notifications", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/admin/abuse
   */
  getAdminAbuse(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/admin/abuse", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/abuse/keys/{key}/reinstate
   */
  postAdminAbuseKeysKeyReinstate(input: { "key": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/abuse/keys/{key}/reinstate", input ?? {}, [{"name":"key","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/abuse/keys/{key}/unthrottle
   */
  postAdminAbuseKeysKeyUnthrottle(input: { "key": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/abuse/keys/{key}/unthrottle", input ?? {}, [{"name":"key","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/admin/attention
   */
  getAdminAttention(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/admin/attention", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/admin/builds
   */
  getAdminBuilds(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/admin/builds", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /api/admin/builds
   */
  postAdminBuilds(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/builds", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/builds/{build}/cancel
   */
  postAdminBuildsBuildCancel(input: { "build": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/builds/{build}/cancel", input ?? {}, [{"name":"build","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/builds/{build}/resume
   */
  postAdminBuildsBuildResume(input: { "build": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/builds/{build}/resume", input ?? {}, [{"name":"build","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/admin/builds/{id}
   */
  getAdminBuildsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/admin/builds/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /api/admin/corrections
   */
  getAdminCorrections(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/admin/corrections", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/corrections/{id}/review
   */
  postAdminCorrectionsIdReview(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/corrections/{id}/review", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/admin/coverage
   */
  getAdminCoverage(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/admin/coverage", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /api/admin/customers
   */
  getAdminCustomers(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/admin/customers", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/admin/customers/{id}
   */
  getAdminCustomersId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/admin/customers/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/customers/{id}/grants
   */
  postAdminCustomersIdGrants(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/customers/{id}/grants", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/customers/{id}/grants/{grant}/revoke
   */
  postAdminCustomersIdGrantsGrantRevoke(input: { "id": string; "grant": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/customers/{id}/grants/{grant}/revoke", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"grant","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/customers/{id}/keys/{key}/revoke
   */
  postAdminCustomersIdKeysKeyRevoke(input: { "id": string; "key": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/customers/{id}/keys/{key}/revoke", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"key","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/customers/{id}/suspend
   */
  postAdminCustomersIdSuspend(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/customers/{id}/suspend", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/customers/{id}/trial
   */
  postAdminCustomersIdTrial(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/customers/{id}/trial", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/customers/{id}/unsuspend
   */
  postAdminCustomersIdUnsuspend(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/customers/{id}/unsuspend", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/admin/customers/{id}/usage
   */
  getAdminCustomersIdUsage(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/admin/customers/{id}/usage", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/admin/dogfood
   */
  getAdminDogfood(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/admin/dogfood", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/admin/flags
   */
  getAdminFlags(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/admin/flags", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/flags/{flag}/rollout
   */
  postAdminFlagsFlagRollout(input: { "flag": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/flags/{flag}/rollout", input ?? {}, [{"name":"flag","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/flags/{flag}/rollout/clear
   */
  postAdminFlagsFlagRolloutClear(input: { "flag": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/flags/{flag}/rollout/clear", input ?? {}, [{"name":"flag","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/flags/{flag}/teams/{id}
   */
  postAdminFlagsFlagTeamsId(input: { "flag": string; "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/flags/{flag}/teams/{id}", input ?? {}, [{"name":"flag","in":"path","required":true},{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/flags/{flag}/teams/{id}/reset
   */
  postAdminFlagsFlagTeamsIdReset(input: { "flag": string; "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/flags/{flag}/teams/{id}/reset", input ?? {}, [{"name":"flag","in":"path","required":true},{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/admin/instances
   */
  getAdminInstances(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/admin/instances", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/admin/instances
   */
  postAdminInstances(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/instances", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/admin/instances/{id}
   */
  deleteAdminInstancesId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/admin/instances/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/admin/release
   */
  getAdminRelease(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/admin/release", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /api/admin/release/rollback
   */
  postAdminReleaseRollback(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/admin/release/rollback", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/admin/sources
   */
  getAdminSources(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/admin/sources", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /api/admin/sources/{id}
   */
  getAdminSourcesId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/admin/sources/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /api/admin/tile-health
   */
  getAdminTileHealth(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/admin/tile-health", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/alerts/
   */
  getAlerts(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/alerts/", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/alerts/{id}/read
   */
  postAlertsIdRead(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/alerts/{id}/read", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/analytics/blog
   */
  getAnalyticsBlog(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/analytics/blog", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/analytics/browsers
   */
  getAnalyticsBrowsers(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/analytics/browsers", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/analytics/countries
   */
  getAnalyticsCountries(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/analytics/countries", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/analytics/devices
   */
  getAnalyticsDevices(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/analytics/devices", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/analytics/events
   */
  getAnalyticsEvents(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/analytics/events", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/analytics/marketing
   */
  getAnalyticsMarketing(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/analytics/marketing", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/analytics/pages
   */
  getAnalyticsPages(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/analytics/pages", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/analytics/referrers
   */
  getAnalyticsReferrers(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/analytics/referrers", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/analytics/web
   */
  getAnalyticsWeb(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/analytics/web", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/audit-log
   */
  getAuditLog(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/audit-log", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/audit-log/actors
   */
  getAuditLogActors(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/audit-log/actors", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/audit-log/export
   */
  getAuditLogExport(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/audit-log/export", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/auth/impersonation/status
   */
  getAuthImpersonationStatus(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/auth/impersonation/status", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/auth/impersonation/stop
   */
  postAuthImpersonationStop(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/auth/impersonation/stop", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/batches
   */
  getBatches(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/batches", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/batches/{id}/results
   */
  getBatchesIdResults(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/batches/{id}/results", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/billing/
   */
  getBilling(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/billing/", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/billing/account
   */
  getBillingAccount(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/billing/account", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/billing/address/suggest
   */
  getBillingAddressSuggest(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/billing/address/suggest", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/billing/cancel
   */
  postBillingCancel(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/billing/cancel", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/billing/checkout
   */
  postBillingCheckout(input: { body: { "plan": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/billing/checkout", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * PUT /api/billing/details
   */
  putBillingDetails(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PUT", "/api/billing/details", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/billing/invoices
   */
  getBillingInvoices(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/billing/invoices", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/billing/invoices/upcoming
   */
  getBillingInvoicesUpcoming(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/billing/invoices/upcoming", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/billing/plan
   */
  postBillingPlan(input: { body: { "plan": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/billing/plan", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/billing/plan/preview
   */
  getBillingPlanPreview(input: { "plan": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/billing/plan/preview", input ?? {}, [{"name":"plan","in":"query","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/billing/portal
   */
  postBillingPortal(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/billing/portal", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/billing/resume
   */
  postBillingResume(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/billing/resume", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/billing/sla
   */
  getBillingSla(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/billing/sla", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/billing/spend-cap/
   */
  getBillingSpendCap(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/billing/spend-cap/", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /api/billing/spend-cap/
   */
  patchBillingSpendCap(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/billing/spend-cap/", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/changelog/feed.xml
   */
  getChangelogFeedXml(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/changelog/feed.xml", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /api/cli/connect
   */
  postCliConnect(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/cli/connect", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/cli/connect/{code}
   */
  getCliConnectCode(input: { "code": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/cli/connect/{code}", input ?? {}, [{"name":"code","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/cli/connect/{code}/approve
   */
  postCliConnectCodeApprove(input: { "code": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/cli/connect/{code}/approve", input ?? {}, [{"name":"code","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/cli/connect/{code}/describe
   */
  getCliConnectCodeDescribe(input: { "code": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/cli/connect/{code}/describe", input ?? {}, [{"name":"code","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/client-errors
   */
  postClientErrors(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/client-errors", {}, [], null, "application/json", [], options)
  },

  /**
   * contact.send
   */
  contactSend(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/contact", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/coverage-qa.schema.json
   */
  getCoverageQaSchemaJson(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/coverage-qa.schema.json", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/coverage.geojson
   */
  getCoverageGeojson(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/coverage.geojson", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /api/coverage.json
   */
  getCoverageJson(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/coverage.json", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /api/coverage.schema.json
   */
  getCoverageSchemaJson(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/coverage.schema.json", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/coverage/{country}
   */
  getCoverageCountry(input: { "country": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/coverage/{country}", input ?? {}, [{"name":"country","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /api/csrf-token
   */
  getCsrfToken(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/csrf-token", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/activity
   */
  getDashboardActivity(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/activity", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/analytics/marketing
   */
  getDashboardAnalyticsMarketing(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/analytics/marketing", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/analytics/web
   */
  getDashboardAnalyticsWeb(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/analytics/web", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/auth/me
   */
  getDashboardAuthMe(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/auth/me", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/billing
   */
  getDashboardBilling(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/billing", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/blog
   */
  getDashboardBlog(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/blog", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/blog
   */
  postDashboardBlog(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/blog", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/blog/{slug}
   */
  getDashboardBlogSlug(input: { "slug": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/blog/{slug}", input ?? {}, [{"name":"slug","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/blog/{slug}
   */
  deleteDashboardBlogSlug(input: { "slug": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/blog/{slug}", input ?? {}, [{"name":"slug","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/blog/{slug}
   */
  patchDashboardBlogSlug(input: { "slug": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/blog/{slug}", input ?? {}, [{"name":"slug","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/buddy/chat
   */
  getDashboardBuddyChat(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/buddy/chat", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/buddy/chat
   */
  postDashboardBuddyChat(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/buddy/chat", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/buddy/chat/clear
   */
  postDashboardBuddyChatClear(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/buddy/chat/clear", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/ci/repos/{owner}/{name}/runs
   */
  getDashboardCiReposOwnerNameRuns(input: { "owner": string; "name": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/ci/repos/{owner}/{name}/runs", input ?? {}, [{"name":"owner","in":"path","required":true},{"name":"name","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/ci/repos/{owner}/{name}/runs/{runId}/jobs
   */
  getDashboardCiReposOwnerNameRunsRunIdJobs(input: { "owner": string; "name": string; "runId": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/ci/repos/{owner}/{name}/runs/{runId}/jobs", input ?? {}, [{"name":"owner","in":"path","required":true},{"name":"name","in":"path","required":true},{"name":"runId","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/ci/runner-history
   */
  getDashboardCiRunnerHistory(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/ci/runner-history", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/ci/status
   */
  getDashboardCiStatus(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/ci/status", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/cloud
   */
  getDashboardCloud(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/cloud", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/data/activity
   */
  getDashboardDataActivity(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/data/activity", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/data/subscribers
   */
  getDashboardDataSubscribers(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/data/subscribers", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/data/teams
   */
  getDashboardDataTeams(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/data/teams", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/data/users
   */
  getDashboardDataUsers(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/data/users", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/deployments
   */
  getDashboardDeployments(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/deployments", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/deployments
   */
  postDashboardDeployments(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/deployments", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/deployments/avg-time
   */
  getDashboardDeploymentsAvgTime(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/deployments/avg-time", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/deployments/count
   */
  getDashboardDeploymentsCount(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/deployments/count", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/deployments/preview
   */
  postDashboardDeploymentsPreview(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/deployments/preview", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/deployments/recent
   */
  getDashboardDeploymentsRecent(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/deployments/recent", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/deployments/rollback
   */
  postDashboardDeploymentsRollback(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/deployments/rollback", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/deployments/rollback/preview
   */
  postDashboardDeploymentsRollbackPreview(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/deployments/rollback/preview", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/deployments/script
   */
  getDashboardDeploymentsScript(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/deployments/script", {}, [], null, "application/json", [], options)
  },

  /**
   * PUT /api/dashboard/deployments/script
   */
  putDashboardDeploymentsScript(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PUT", "/api/dashboard/deployments/script", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/deployments/terminal
   */
  getDashboardDeploymentsTerminal(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/deployments/terminal", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/deployments/{id}
   */
  getDashboardDeploymentsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/deployments/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/dns
   */
  getDashboardDns(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/dns", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/email/activity
   */
  getDashboardEmailActivity(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/email/activity", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/email/captured
   */
  getDashboardEmailCaptured(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/email/captured", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/email/captured/{id}
   */
  getDashboardEmailCapturedId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/email/captured/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/email/inbox
   */
  getDashboardEmailInbox(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/email/inbox", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/email/inbox/{id}
   */
  getDashboardEmailInboxId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/email/inbox/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/email/inbox/{id}
   */
  deleteDashboardEmailInboxId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/email/inbox/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/email/inbox/{id}/attachments/{attachmentId}
   */
  getDashboardEmailInboxIdAttachmentsAttachmentId(input: { "id": string; "attachmentId": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/email/inbox/{id}/attachments/{attachmentId}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"attachmentId","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/email/preferences
   */
  getDashboardEmailPreferences(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/email/preferences", {}, [], null, "application/json", [], options)
  },

  /**
   * PUT /api/dashboard/email/preferences
   */
  putDashboardEmailPreferences(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PUT", "/api/dashboard/email/preferences", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/email/read
   */
  postDashboardEmailRead(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/email/read", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/email/send
   */
  postDashboardEmailSend(input: { body: { "to": string; "subject": string; "body": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/email/send", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/email/stats
   */
  getDashboardEmailStats(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/email/stats", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/email/unread
   */
  postDashboardEmailUnread(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/email/unread", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/environment
   */
  getDashboardEnvironment(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/environment", {}, [], null, "application/json", [], options)
  },

  /**
   * PUT /api/dashboard/environment
   */
  putDashboardEnvironment(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PUT", "/api/dashboard/environment", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/event-metrics
   */
  getDashboardEventMetrics(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/event-metrics", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/event-metrics
   */
  postDashboardEventMetrics(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/event-metrics", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/files
   */
  getDashboardFiles(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/files", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/files
   */
  deleteDashboardFiles(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/files", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/files
   */
  patchDashboardFiles(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/files", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/files/directories
   */
  postDashboardFilesDirectories(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/files/directories", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/files/duplicates
   */
  postDashboardFilesDuplicates(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/files/duplicates", {}, [], null, "application/json", [], options)
  },

  /**
   * PUT /api/dashboard/files/favorite
   */
  putDashboardFilesFavorite(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PUT", "/api/dashboard/files/favorite", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/files/inspect
   */
  getDashboardFilesInspect(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/files/inspect", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/files/reprocess
   */
  postDashboardFilesReprocess(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/files/reprocess", {}, [], null, "application/json", [], options)
  },

  /**
   * PUT /api/dashboard/files/tags
   */
  putDashboardFilesTags(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PUT", "/api/dashboard/files/tags", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/files/transform
   */
  postDashboardFilesTransform(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/files/transform", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/files/uploads
   */
  postDashboardFilesUploads(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/files/uploads", {}, [], null, "application/json", [], options)
  },

  /**
   * PUT /api/dashboard/files/visibility
   */
  putDashboardFilesVisibility(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PUT", "/api/dashboard/files/visibility", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/health
   */
  getDashboardHealth(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/health", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/home
   */
  getDashboardHome(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/home", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/insights
   */
  getDashboardInsights(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/insights", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/jobs
   */
  getDashboardJobs(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/jobs", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/jobs/definitions
   */
  getDashboardJobsDefinitions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/jobs/definitions", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/jobs/stats
   */
  getDashboardJobsStats(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/jobs/stats", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/jobs/{id}
   */
  getDashboardJobsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/jobs/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/jobs/{id}/retry
   */
  postDashboardJobsIdRetry(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/jobs/{id}/retry", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/kanban/boards
   */
  getDashboardKanbanBoards(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/kanban/boards", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/kanban/boards
   */
  postDashboardKanbanBoards(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/kanban/boards", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/kanban/boards/reorder
   */
  postDashboardKanbanBoardsReorder(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/kanban/boards/reorder", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/kanban/boards/{id}
   */
  getDashboardKanbanBoardsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/kanban/boards/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/kanban/boards/{id}
   */
  deleteDashboardKanbanBoardsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/kanban/boards/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/kanban/boards/{id}
   */
  patchDashboardKanbanBoardsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/kanban/boards/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/kanban/cards
   */
  postDashboardKanbanCards(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/kanban/cards", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/kanban/cards/reorder
   */
  postDashboardKanbanCardsReorder(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/kanban/cards/reorder", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/kanban/cards/{id}
   */
  getDashboardKanbanCardsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/kanban/cards/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/kanban/cards/{id}
   */
  deleteDashboardKanbanCardsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/kanban/cards/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/kanban/cards/{id}
   */
  patchDashboardKanbanCardsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/kanban/cards/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/kanban/cards/{id}/assignees
   */
  postDashboardKanbanCardsIdAssignees(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/kanban/cards/{id}/assignees", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/kanban/cards/{id}/comments
   */
  postDashboardKanbanCardsIdComments(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/kanban/cards/{id}/comments", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/kanban/cards/{id}/labels
   */
  postDashboardKanbanCardsIdLabels(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/kanban/cards/{id}/labels", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/kanban/columns
   */
  postDashboardKanbanColumns(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/kanban/columns", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/kanban/columns/reorder
   */
  postDashboardKanbanColumnsReorder(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/kanban/columns/reorder", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/kanban/columns/{id}
   */
  deleteDashboardKanbanColumnsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/kanban/columns/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/kanban/columns/{id}
   */
  patchDashboardKanbanColumnsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/kanban/columns/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/kanban/comments/{id}
   */
  deleteDashboardKanbanCommentsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/kanban/comments/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/kanban/comments/{id}
   */
  patchDashboardKanbanCommentsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/kanban/comments/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/kanban/labels
   */
  postDashboardKanbanLabels(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/kanban/labels", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/kanban/labels/{id}
   */
  deleteDashboardKanbanLabelsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/kanban/labels/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/kanban/labels/{id}
   */
  patchDashboardKanbanLabelsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/kanban/labels/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/kanban/users
   */
  getDashboardKanbanUsers(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/kanban/users", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/library/components
   */
  getDashboardLibraryComponents(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/library/components", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/library/components
   */
  postDashboardLibraryComponents(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/library/components", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/library/dependencies
   */
  getDashboardLibraryDependencies(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/library/dependencies", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/library/functions
   */
  getDashboardLibraryFunctions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/library/functions", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/library/functions
   */
  postDashboardLibraryFunctions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/library/functions", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/library/packages
   */
  getDashboardLibraryPackages(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/library/packages", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/logs
   */
  getDashboardLogs(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/logs", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/mail-settings
   */
  getDashboardMailSettings(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/mail-settings", {}, [], null, "application/json", [], options)
  },

  /**
   * PUT /api/dashboard/mail-settings
   */
  putDashboardMailSettings(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PUT", "/api/dashboard/mail-settings", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/mailboxes
   */
  getDashboardMailboxes(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/mailboxes", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/markdown
   */
  postDashboardMarkdown(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/markdown", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/marketing/campaigns
   */
  getDashboardMarketingCampaigns(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/marketing/campaigns", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/marketing/campaigns
   */
  postDashboardMarketingCampaigns(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/marketing/campaigns", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/marketing/campaigns/{id}
   */
  deleteDashboardMarketingCampaignsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/marketing/campaigns/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/marketing/campaigns/{id}
   */
  patchDashboardMarketingCampaignsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/marketing/campaigns/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/marketing/campaigns/{id}/cancel
   */
  postDashboardMarketingCampaignsIdCancel(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/marketing/campaigns/{id}/cancel", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/marketing/campaigns/{id}/schedule
   */
  postDashboardMarketingCampaignsIdSchedule(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/marketing/campaigns/{id}/schedule", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/marketing/campaigns/{id}/send
   */
  postDashboardMarketingCampaignsIdSend(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/marketing/campaigns/{id}/send", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/marketing/lists
   */
  getDashboardMarketingLists(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/marketing/lists", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/marketing/lists
   */
  postDashboardMarketingLists(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/marketing/lists", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/marketing/lists/{id}
   */
  deleteDashboardMarketingListsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/marketing/lists/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/marketing/lists/{id}
   */
  patchDashboardMarketingListsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/marketing/lists/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/marketing/social-posts
   */
  getDashboardMarketingSocialPosts(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/marketing/social-posts", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/marketing/social-posts
   */
  postDashboardMarketingSocialPosts(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/marketing/social-posts", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/marketing/social-posts/{id}
   */
  deleteDashboardMarketingSocialPostsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/marketing/social-posts/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/marketing/social-posts/{id}
   */
  patchDashboardMarketingSocialPostsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/marketing/social-posts/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/marketplace
   */
  getDashboardMarketplace(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/marketplace", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/marketplace/checkout
   */
  postDashboardMarketplaceCheckout(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/marketplace/checkout", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/marketplace/install
   */
  postDashboardMarketplaceInstall(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/marketplace/install", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/marketplace/verify-license
   */
  postDashboardMarketplaceVerifyLicense(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/marketplace/verify-license", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/models
   */
  getDashboardModels(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/models", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/models/{dashboardModel}/{id}/actions/{dashboardAction}
   */
  postDashboardModelsDashboardModelIdActionsDashboardAction(input: { "dashboardModel": string; "id": string; "dashboardAction": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/models/{dashboardModel}/{id}/actions/{dashboardAction}", input ?? {}, [{"name":"dashboardModel","in":"path","required":true},{"name":"id","in":"path","required":true},{"name":"dashboardAction","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/models/{slug}
   */
  getDashboardModelsSlug(input: { "slug": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/models/{slug}", input ?? {}, [{"name":"slug","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/models/{slug}
   */
  postDashboardModelsSlug(input: { "slug": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/models/{slug}", input ?? {}, [{"name":"slug","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/models/{slug}/export
   */
  getDashboardModelsSlugExport(input: { "slug": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/models/{slug}/export", input ?? {}, [{"name":"slug","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/models/{slug}/options
   */
  getDashboardModelsSlugOptions(input: { "slug": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/models/{slug}/options", input ?? {}, [{"name":"slug","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/models/{slug}/uploads
   */
  postDashboardModelsSlugUploads(input: { "slug": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/models/{slug}/uploads", input ?? {}, [{"name":"slug","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/models/{slug}/{id}
   */
  deleteDashboardModelsSlugId(input: { "slug": string; "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/models/{slug}/{id}", input ?? {}, [{"name":"slug","in":"path","required":true},{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/models/{slug}/{id}
   */
  patchDashboardModelsSlugId(input: { "slug": string; "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/models/{slug}/{id}", input ?? {}, [{"name":"slug","in":"path","required":true},{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/models/{slug}/{id}/related
   */
  getDashboardModelsSlugIdRelated(input: { "slug": string; "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/models/{slug}/{id}/related", input ?? {}, [{"name":"slug","in":"path","required":true},{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/models/{slug}/{id}/save
   */
  patchDashboardModelsSlugIdSave(input: { "slug": string; "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/models/{slug}/{id}/save", input ?? {}, [{"name":"slug","in":"path","required":true},{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/monitoring/errors
   */
  getDashboardMonitoringErrors(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/monitoring/errors", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/monitoring/errors
   */
  deleteDashboardMonitoringErrors(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/monitoring/errors", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/monitoring/errors/group
   */
  getDashboardMonitoringErrorsGroup(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/monitoring/errors/group", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/monitoring/errors/ignore
   */
  patchDashboardMonitoringErrorsIgnore(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/monitoring/errors/ignore", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/monitoring/errors/resolve
   */
  patchDashboardMonitoringErrorsResolve(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/monitoring/errors/resolve", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/monitoring/errors/stats
   */
  getDashboardMonitoringErrorsStats(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/monitoring/errors/stats", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/monitoring/errors/timeline
   */
  getDashboardMonitoringErrorsTimeline(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/monitoring/errors/timeline", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/monitoring/errors/unresolve
   */
  patchDashboardMonitoringErrorsUnresolve(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/monitoring/errors/unresolve", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/monitoring/errors/{id}
   */
  getDashboardMonitoringErrorsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/monitoring/errors/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/notification-deliveries
   */
  getDashboardNotificationDeliveries(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/notification-deliveries", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/notification-deliveries/history
   */
  getDashboardNotificationDeliveriesHistory(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/notification-deliveries/history", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/notification-deliveries/overview
   */
  getDashboardNotificationDeliveriesOverview(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/notification-deliveries/overview", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/notification-deliveries/{id}/retry
   */
  postDashboardNotificationDeliveriesIdRetry(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/notification-deliveries/{id}/retry", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/onboarding/app
   */
  getDashboardOnboardingApp(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/onboarding/app", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/operations/audit
   */
  getDashboardOperationsAudit(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/operations/audit", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/operations/audit/application
   */
  getDashboardOperationsAuditApplication(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/operations/audit/application", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/operations/changes
   */
  getDashboardOperationsChanges(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/operations/changes", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/operations/changes/releases/{id}/decision
   */
  postDashboardOperationsChangesReleasesIdDecision(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/operations/changes/releases/{id}/decision", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/operations/incidents
   */
  getDashboardOperationsIncidents(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/operations/incidents", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/operations/incidents/{id}
   */
  patchDashboardOperationsIncidentsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/operations/incidents/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/operations/migrations
   */
  getDashboardOperationsMigrations(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/operations/migrations", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/operations/migrations/apply
   */
  postDashboardOperationsMigrationsApply(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/operations/migrations/apply", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/operations/migrations/reconcile
   */
  postDashboardOperationsMigrationsReconcile(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/operations/migrations/reconcile", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/operations/recovery
   */
  getDashboardOperationsRecovery(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/operations/recovery", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/operations/recovery/destinations
   */
  postDashboardOperationsRecoveryDestinations(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/operations/recovery/destinations", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/operations/recovery/destinations/{id}/test
   */
  postDashboardOperationsRecoveryDestinationsIdTest(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/operations/recovery/destinations/{id}/test", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/operations/recovery/points/{id}/protection
   */
  patchDashboardOperationsRecoveryPointsIdProtection(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/operations/recovery/points/{id}/protection", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/operations/recovery/points/{id}/restore
   */
  postDashboardOperationsRecoveryPointsIdRestore(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/operations/recovery/points/{id}/restore", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/operations/recovery/points/{id}/verify
   */
  postDashboardOperationsRecoveryPointsIdVerify(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/operations/recovery/points/{id}/verify", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/operations/recovery/policies
   */
  postDashboardOperationsRecoveryPolicies(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/operations/recovery/policies", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/operations/recovery/policies/{id}/run
   */
  postDashboardOperationsRecoveryPoliciesIdRun(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/operations/recovery/policies/{id}/run", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/operations/recovery/retention
   */
  postDashboardOperationsRecoveryRetention(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/operations/recovery/retention", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/operations/scheduler
   */
  getDashboardOperationsScheduler(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/operations/scheduler", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/operations/scheduler/{name}
   */
  patchDashboardOperationsSchedulerName(input: { "name": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/operations/scheduler/{name}", input ?? {}, [{"name":"name","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/operations/scheduler/{name}/run
   */
  postDashboardOperationsSchedulerNameRun(input: { "name": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/operations/scheduler/{name}/run", input ?? {}, [{"name":"name","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/page-builder
   */
  getDashboardPageBuilder(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/page-builder", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/page-builder
   */
  deleteDashboardPageBuilder(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/page-builder", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/page-builder/generate
   */
  postDashboardPageBuilderGenerate(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/page-builder/generate", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/page-builder/save
   */
  postDashboardPageBuilderSave(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/page-builder/save", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/preferences
   */
  getDashboardPreferences(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/preferences", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/preferences
   */
  patchDashboardPreferences(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/preferences", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/queries
   */
  getDashboardQueries(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/queries", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/queries/{id}
   */
  getDashboardQueriesId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/queries/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/queue/batches
   */
  getDashboardQueueBatches(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/queue/batches", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/queue/batches/{id}
   */
  getDashboardQueueBatchesId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/queue/batches/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/queue/batches/{id}/cancel
   */
  postDashboardQueueBatchesIdCancel(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/queue/batches/{id}/cancel", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/queue/dlq
   */
  getDashboardQueueDlq(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/queue/dlq", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/queue/dlq
   */
  deleteDashboardQueueDlq(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/queue/dlq", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/queue/dlq/{id}/retry
   */
  postDashboardQueueDlqIdRetry(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/queue/dlq/{id}/retry", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/queue/failed
   */
  deleteDashboardQueueFailed(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/queue/failed", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/queue/failed/{id}
   */
  deleteDashboardQueueFailedId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/queue/failed/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/queue/metrics
   */
  getDashboardQueueMetrics(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/queue/metrics", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/queue/pause
   */
  postDashboardQueuePause(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/queue/pause", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/queue/quarantine
   */
  getDashboardQueueQuarantine(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/queue/quarantine", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/queue/quarantine
   */
  postDashboardQueueQuarantine(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/queue/quarantine", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/queue/quarantine/{jobName}
   */
  deleteDashboardQueueQuarantineJobName(input: { "jobName": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/queue/quarantine/{jobName}", input ?? {}, [{"name":"jobName","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/queue/resume
   */
  postDashboardQueueResume(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/queue/resume", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/queue/retry-failed
   */
  postDashboardQueueRetryFailed(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/queue/retry-failed", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/queue/stats
   */
  getDashboardQueueStats(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/queue/stats", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/queue/workers
   */
  getDashboardQueueWorkers(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/queue/workers", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/rbac/permissions
   */
  getDashboardRbacPermissions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/rbac/permissions", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/rbac/permissions
   */
  postDashboardRbacPermissions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/rbac/permissions", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/rbac/permissions/{name}
   */
  deleteDashboardRbacPermissionsName(input: { "name": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/rbac/permissions/{name}", input ?? {}, [{"name":"name","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/rbac/roles
   */
  getDashboardRbacRoles(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/rbac/roles", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/rbac/roles
   */
  postDashboardRbacRoles(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/rbac/roles", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/rbac/roles/{name}
   */
  deleteDashboardRbacRolesName(input: { "name": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/rbac/roles/{name}", input ?? {}, [{"name":"name","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/rbac/roles/{name}/permissions
   */
  getDashboardRbacRolesNamePermissions(input: { "name": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/rbac/roles/{name}/permissions", input ?? {}, [{"name":"name","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/rbac/roles/{name}/permissions
   */
  postDashboardRbacRolesNamePermissions(input: { "name": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/rbac/roles/{name}/permissions", input ?? {}, [{"name":"name","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/rbac/users
   */
  getDashboardRbacUsers(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/rbac/users", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/rbac/users/{id}/roles
   */
  getDashboardRbacUsersIdRoles(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/rbac/users/{id}/roles", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/rbac/users/{id}/roles
   */
  postDashboardRbacUsersIdRoles(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/rbac/users/{id}/roles", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/realtime
   */
  getDashboardRealtime(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/realtime", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/releases
   */
  getDashboardReleases(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/releases", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/remote/commands
   */
  getDashboardRemoteCommands(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/remote/commands", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/remote/run
   */
  postDashboardRemoteRun(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/remote/run", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/remote/terminals
   */
  postDashboardRemoteTerminals(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/remote/terminals", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/remote/terminals/{id}
   */
  deleteDashboardRemoteTerminalsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/remote/terminals/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/remote/terminals/{id}/input
   */
  postDashboardRemoteTerminalsIdInput(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/remote/terminals/{id}/input", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/remote/terminals/{id}/resize
   */
  postDashboardRemoteTerminalsIdResize(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/remote/terminals/{id}/resize", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/remote/terminals/{id}/stream
   */
  getDashboardRemoteTerminalsIdStream(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/remote/terminals/{id}/stream", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/requests
   */
  getDashboardRequests(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/requests", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/search
   */
  getDashboardSearch(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/search", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/search-engine
   */
  getDashboardSearchEngine(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/search-engine", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/security/compliance
   */
  getDashboardSecurityCompliance(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/security/compliance", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/security/compliance/evidence
   */
  postDashboardSecurityComplianceEvidence(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/security/compliance/evidence", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/security/quarantine
   */
  getDashboardSecurityQuarantine(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/security/quarantine", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/security/quarantine/{id}
   */
  deleteDashboardSecurityQuarantineId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/security/quarantine/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/security/quarantine/{id}/restore
   */
  postDashboardSecurityQuarantineIdRestore(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/security/quarantine/{id}/restore", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/serverless
   */
  getDashboardServerless(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/serverless", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/servers
   */
  getDashboardServers(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/servers", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/servers/{id}
   */
  getDashboardServersId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/servers/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/setup
   */
  postDashboardSetup(input: { body: { "name": string; "email": string; "password": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/setup", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/setup/validate
   */
  postDashboardSetupValidate(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/setup/validate", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/sidebar-order
   */
  getDashboardSidebarOrder(options?: RequestOptions): Promise<ApiResult<{ [key: string]: unknown }>> {
    return request(config, "GET", "/api/dashboard/sidebar-order", {}, [], null, "application/json", [], options)
  },

  /**
   * PUT /api/dashboard/sidebar-order
   */
  putDashboardSidebarOrder(input: { body: { "order": Record<string, unknown>; "scope": string } }, options?: RequestOptions): Promise<ApiResult<{ [key: string]: unknown }>> {
    return request(config, "PUT", "/api/dashboard/sidebar-order", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/source/actions
   */
  getDashboardSourceActions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/source/actions", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/source/commands
   */
  getDashboardSourceCommands(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/source/commands", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/source/commands/run
   */
  postDashboardSourceCommandsRun(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/source/commands/run", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/stats
   */
  getDashboardStats(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/stats", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/teams/{id}/invitations
   */
  postDashboardTeamsIdInvitations(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/teams/{id}/invitations", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/teams/{id}/invitations/{invitationId}
   */
  deleteDashboardTeamsIdInvitationsInvitationId(input: { "id": string; "invitationId": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/teams/{id}/invitations/{invitationId}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"invitationId","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/teams/{id}/invitations/{invitationId}/resend
   */
  postDashboardTeamsIdInvitationsInvitationIdResend(input: { "id": string; "invitationId": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/teams/{id}/invitations/{invitationId}/resend", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"invitationId","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/teams/{id}/members/{memberId}
   */
  deleteDashboardTeamsIdMembersMemberId(input: { "id": string; "memberId": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/teams/{id}/members/{memberId}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"memberId","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/teams/{id}/members/{memberId}
   */
  patchDashboardTeamsIdMembersMemberId(input: { "id": string; "memberId": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/teams/{id}/members/{memberId}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"memberId","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/teams/{id}/people
   */
  getDashboardTeamsIdPeople(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/teams/{id}/people", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/users/invitations
   */
  postDashboardUsersInvitations(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/users/invitations", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/webhooks/deliveries/{id}/redeliver
   */
  postDashboardWebhooksDeliveriesIdRedeliver(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/webhooks/deliveries/{id}/redeliver", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/webhooks/endpoints
   */
  getDashboardWebhooksEndpoints(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/webhooks/endpoints", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/webhooks/endpoints
   */
  postDashboardWebhooksEndpoints(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/webhooks/endpoints", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/dashboard/webhooks/endpoints/{id}
   */
  deleteDashboardWebhooksEndpointsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/dashboard/webhooks/endpoints/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/dashboard/webhooks/endpoints/{id}
   */
  patchDashboardWebhooksEndpointsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/dashboard/webhooks/endpoints/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/webhooks/endpoints/{id}/deliveries
   */
  getDashboardWebhooksEndpointsIdDeliveries(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/webhooks/endpoints/{id}/deliveries", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/webhooks/endpoints/{id}/rotate
   */
  postDashboardWebhooksEndpointsIdRotate(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/webhooks/endpoints/{id}/rotate", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/dashboard/webhooks/endpoints/{id}/test
   */
  postDashboardWebhooksEndpointsIdTest(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/dashboard/webhooks/endpoints/{id}/test", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/dashboard/webhooks/events
   */
  getDashboardWebhooksEvents(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dashboard/webhooks/events", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/data/activity
   */
  getDataActivity(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/data/activity", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/data/subscribers
   */
  getDataSubscribers(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/data/subscribers", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/data/teams
   */
  getDataTeams(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/data/teams", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/data/users
   */
  getDataUsers(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/data/users", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dev/emails
   */
  getDevEmails(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dev/emails", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/dev/emails/{name}
   */
  getDevEmailsName(input: { "name": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/dev/emails/{name}", input ?? {}, [{"name":"name","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/devices/
   */
  getDevices(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/devices/", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/devices/
   */
  postDevices(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/devices/", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/devices/{id}
   */
  deleteDevicesId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/devices/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * email.confirm
   */
  emailConfirm(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/email/confirm", {}, [], null, "application/json", [], options)
  },

  /**
   * email.subscribe
   */
  emailSubscribe(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/email/subscribe", {}, [], null, "application/json", [], options)
  },

  /**
   * email.unsubscribe
   */
  emailUnsubscribe(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/email/unsubscribe", {}, [], null, "application/json", [], options)
  },

  /**
   * email.unsubscribe
   */
  emailUnsubscribePost(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/email/unsubscribe", {}, [], null, "application/json", [], options)
  },

  /**
   * feedback.store
   */
  feedbackStore(input: { "token": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/feedback/{token}", input ?? {}, [{"name":"token","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/health/backup
   */
  getHealthBackup(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/health/backup", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/health/data
   */
  getHealthData(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/health/data", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/health/search/eu
   */
  getHealthSearchEu(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/health/search/eu", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/health/search/na
   */
  getHealthSearchNa(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/health/search/na", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/health/tiles
   */
  getHealthTiles(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/health/tiles", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/internal/release/prepare
   */
  getInternalReleasePrepare(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/internal/release/prepare", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/internal/release/prepare
   */
  postInternalReleasePrepare(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/internal/release/prepare", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/internal/release/rollback
   */
  postInternalReleaseRollback(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/internal/release/rollback", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/internal/release/switch
   */
  postInternalReleaseSwitch(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/internal/release/switch", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/internal/replica/invalidate
   */
  postInternalReplicaInvalidate(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/internal/replica/invalidate", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/legal/terms/
   */
  getLegalTerms(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/legal/terms/", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/legal/terms/accept
   */
  postLegalTermsAccept(input: { body: { "version": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/legal/terms/accept", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/marketing/campaigns
   */
  getMarketingCampaigns(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/marketing/campaigns", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/marketing/lists
   */
  getMarketingLists(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/marketing/lists", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/marketing/social-posts
   */
  getMarketingSocialPosts(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/marketing/social-posts", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/me
   */
  deleteMe(input?: { body?: { "password"?: string; "code"?: string; "ceremony"?: string; "credential"?: Record<string, unknown> } }, options?: RequestOptions): Promise<ApiResult<{ "deleted": boolean }>> {
    return request(config, "DELETE", "/api/me", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/monitoring/errors
   */
  getMonitoringErrors(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/monitoring/errors", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/monitoring/errors
   */
  deleteMonitoringErrors(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/monitoring/errors", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/monitoring/errors/group
   */
  getMonitoringErrorsGroup(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/monitoring/errors/group", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /api/monitoring/errors/ignore
   */
  patchMonitoringErrorsIgnore(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/monitoring/errors/ignore", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /api/monitoring/errors/resolve
   */
  patchMonitoringErrorsResolve(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/monitoring/errors/resolve", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/monitoring/errors/stats
   */
  getMonitoringErrorsStats(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/monitoring/errors/stats", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/monitoring/errors/timeline
   */
  getMonitoringErrorsTimeline(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/monitoring/errors/timeline", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /api/monitoring/errors/unresolve
   */
  patchMonitoringErrorsUnresolve(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/monitoring/errors/unresolve", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/monitoring/errors/{id}
   */
  getMonitoringErrorsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/monitoring/errors/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * newsletter.webhooks
   */
  newsletterWebhooks(input: { "provider": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/newsletter/webhooks/{provider}", input ?? {}, [{"name":"provider","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/notifications/dashboard
   */
  getNotificationsDashboard(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/notifications/dashboard", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/notifications/email
   */
  getNotificationsEmail(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/notifications/email", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/notifications/history
   */
  getNotificationsHistory(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/notifications/history", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/notifications/sms
   */
  getNotificationsSms(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/notifications/sms", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/ops/alarms
   */
  postOpsAlarms(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/ops/alarms", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/overlays/
   */
  getOverlays(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/overlays/", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /api/overlays/
   */
  postOverlays(options?: RequestOptions): Promise<ApiResult<Record<string, unknown> | null>> {
    return request(config, "POST", "/api/overlays/", {}, [], null, "application/json, application/problem+json", [], options)
  },

  /**
   * POST /api/overlays/import
   */
  postOverlaysImport(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/api/overlays/import", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * DELETE /api/overlays/{id}
   */
  deleteOverlaysId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown> | null>> {
    return request(config, "DELETE", "/api/overlays/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json, application/problem+json", [], options)
  },

  /**
   * PATCH /api/overlays/{id}
   */
  patchOverlaysId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "PATCH", "/api/overlays/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /api/playground/map
   */
  getPlaygroundMap(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/playground/map", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /api/playground/retrieve/{id}
   */
  getPlaygroundRetrieveId(input: { "id": string; "session_token"?: string; "language"?: string; "include"?: string; "format"?: string; "fields"?: string }, options?: RequestOptions): Promise<ApiResult<{ "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> }>> {
    return request(config, "GET", "/api/playground/retrieve/{id}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"session_token","in":"query","required":false},{"name":"language","in":"query","required":false},{"name":"include","in":"query","required":false},{"name":"format","in":"query","required":false},{"name":"fields","in":"query","required":false}], null, "application/json, application/problem+json", [], options)
  },

  /**
   * GET /api/playground/reverse
   */
  getPlaygroundReverse(input?: { "lat"?: number; "lng"?: number; "radius"?: string; "language"?: string; "types"?: string; "categories"?: string; "limit"?: string; "include"?: string; "format"?: string; "fields"?: string }, options?: RequestOptions): Promise<ApiResult<{ "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> }>> {
    return request(config, "GET", "/api/playground/reverse", input ?? {}, [{"name":"lat","in":"query","required":false},{"name":"lng","in":"query","required":false},{"name":"radius","in":"query","required":false},{"name":"language","in":"query","required":false},{"name":"types","in":"query","required":false},{"name":"categories","in":"query","required":false},{"name":"limit","in":"query","required":false},{"name":"include","in":"query","required":false},{"name":"format","in":"query","required":false},{"name":"fields","in":"query","required":false}], null, "application/json, application/problem+json", [], options)
  },

  /**
   * GET /api/playground/search
   */
  getPlaygroundSearch(input?: { "q"?: string; "proximity"?: string; "lat"?: string; "lng"?: string; "bbox"?: string; "countries"?: string; "language"?: string; "types"?: string; "categories"?: string; "limit"?: string; "include"?: string; "debug"?: string; "format"?: string; "fields"?: string }, options?: RequestOptions): Promise<ApiResult<{ "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> }>> {
    return request(config, "GET", "/api/playground/search", input ?? {}, [{"name":"q","in":"query","required":false},{"name":"proximity","in":"query","required":false},{"name":"lat","in":"query","required":false},{"name":"lng","in":"query","required":false},{"name":"bbox","in":"query","required":false},{"name":"countries","in":"query","required":false},{"name":"language","in":"query","required":false},{"name":"types","in":"query","required":false},{"name":"categories","in":"query","required":false},{"name":"limit","in":"query","required":false},{"name":"include","in":"query","required":false},{"name":"debug","in":"query","required":false},{"name":"format","in":"query","required":false},{"name":"fields","in":"query","required":false}], null, "application/json, application/problem+json", [], options)
  },

  /**
   * GET /api/playground/suggest
   */
  getPlaygroundSuggest(input?: { "q"?: string; "proximity"?: string; "lat"?: string; "lng"?: string; "bbox"?: string; "countries"?: string; "language"?: string; "types"?: string; "categories"?: string; "limit"?: string; "session_token"?: string; "debug"?: string; "format"?: string; "fields"?: string }, options?: RequestOptions): Promise<ApiResult<{ "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> }>> {
    return request(config, "GET", "/api/playground/suggest", input ?? {}, [{"name":"q","in":"query","required":false},{"name":"proximity","in":"query","required":false},{"name":"lat","in":"query","required":false},{"name":"lng","in":"query","required":false},{"name":"bbox","in":"query","required":false},{"name":"countries","in":"query","required":false},{"name":"language","in":"query","required":false},{"name":"types","in":"query","required":false},{"name":"categories","in":"query","required":false},{"name":"limit","in":"query","required":false},{"name":"session_token","in":"query","required":false},{"name":"debug","in":"query","required":false},{"name":"format","in":"query","required":false},{"name":"fields","in":"query","required":false}], null, "application/json, application/problem+json", [], options)
  },

  /**
   * POST /api/playground/verify
   */
  postPlaygroundVerify(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/api/playground/verify", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /api/projects/
   */
  getProjects(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/projects/", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/projects/
   */
  postProjects(input: { body: { "name": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/projects/", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * PATCH /api/projects/{project}
   */
  patchProjectsProject(input: { "project": string; body?: { "name"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/projects/{project}", input ?? {}, [{"name":"project","in":"path","required":true}], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/projects/{project}/archive
   */
  postProjectsProjectArchive(input: { "project": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/projects/{project}/archive", input ?? {}, [{"name":"project","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/projects/{project}/keys
   */
  getProjectsProjectKeys(input: { "project": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/projects/{project}/keys", input ?? {}, [{"name":"project","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/projects/{project}/keys
   */
  postProjectsProjectKeys(input: { "project": string; body: { "name": string; "kind": "publishable" | "secret" } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/projects/{project}/keys", input ?? {}, [{"name":"project","in":"path","required":true}], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * PATCH /api/projects/{project}/keys/{key}
   */
  patchProjectsProjectKeysKey(input: { "project": string; "key": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/projects/{project}/keys/{key}", input ?? {}, [{"name":"project","in":"path","required":true},{"name":"key","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/projects/{project}/keys/{key}/revoke
   */
  postProjectsProjectKeysKeyRevoke(input: { "project": string; "key": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/projects/{project}/keys/{key}/revoke", input ?? {}, [{"name":"project","in":"path","required":true},{"name":"key","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/projects/{project}/keys/{key}/rotate
   */
  postProjectsProjectKeysKeyRotate(input: { "project": string; "key": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/projects/{project}/keys/{key}/rotate", input ?? {}, [{"name":"project","in":"path","required":true},{"name":"key","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/projects/{project}/restore
   */
  postProjectsProjectRestore(input: { "project": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/projects/{project}/restore", input ?? {}, [{"name":"project","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/queries/dashboard
   */
  getQueriesDashboard(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/queries/dashboard", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/queries/frequent
   */
  getQueriesFrequent(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/queries/frequent", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/queries/prune
   */
  postQueriesPrune(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/queries/prune", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/queries/recent
   */
  getQueriesRecent(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/queries/recent", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/queries/slow
   */
  getQueriesSlow(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/queries/slow", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/queries/stats
   */
  getQueriesStats(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/queries/stats", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/queries/timeline
   */
  getQueriesTimeline(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/queries/timeline", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/queries/{id}
   */
  getQueriesId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/queries/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/serverless
   */
  getServerless(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/serverless", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/settings/mail
   */
  getSettingsMail(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/settings/mail", {}, [], null, "application/json", [], options)
  },

  /**
   * PUT /api/settings/mail
   */
  putSettingsMail(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PUT", "/api/settings/mail", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/sso/check
   */
  getSsoCheck(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/sso/check", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /api/sso/connections
   */
  getSsoConnections(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/sso/connections", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /api/sso/connections
   */
  postSsoConnections(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/api/sso/connections", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * DELETE /api/sso/connections/{id}
   */
  deleteSsoConnectionsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "DELETE", "/api/sso/connections/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * POST /api/sso/{id}/acs
   */
  postSsoIdAcs(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/api/sso/{id}/acs", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /api/sso/{id}/metadata.xml
   */
  getSsoIdMetadataXml(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/sso/{id}/metadata.xml", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * POST /api/sso/{id}/oidc/callback
   */
  postSsoIdOidcCallback(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/api/sso/{id}/oidc/callback", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * POST /api/sso/{id}/verify-domain
   */
  postSsoIdVerifyDomain(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/api/sso/{id}/verify-domain", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /api/status
   */
  getStatus(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/status", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/styles/
   */
  getStyles(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/styles/", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/styles/
   */
  postStyles(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/styles/", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/styles/{id}
   */
  deleteStylesId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/styles/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/styles/{id}
   */
  patchStylesId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/styles/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/styles/{id}/publish
   */
  postStylesIdPublish(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/styles/{id}/publish", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/styles/{id}/restore
   */
  postStylesIdRestore(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/styles/{id}/restore", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/support/identity
   */
  getSupportIdentity(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/support/identity", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/team
   */
  getTeam(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/team", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/team-invitation-links/{token}
   */
  getTeamInvitationLinksToken(input: { "token": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/team-invitation-links/{token}", input ?? {}, [{"name":"token","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/team-invitations
   */
  getTeamInvitations(options?: RequestOptions): Promise<ApiResult<{ "data": Array<{ "id": number; "uuid": string; "team_id": number; "email": string; "role": "admin" | "billing" | "member" | "viewer"; "invited_by_user_id"?: number; "accepted_by_user_id"?: number; "status": "pending" | "accepted" | "revoked" | "expired"; "delivery_status": "pending" | "sent" | "failed"; "expires_at": string; "delivered_at"?: string; "accepted_at"?: string; "created_at"?: string; "updated_at"?: string }> }>> {
    return request(config, "GET", "/api/team-invitations", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/team-invitations/{id}
   */
  getTeamInvitationsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<{ "data": { "id": number; "uuid": string; "team_id": number; "email": string; "role": "admin" | "billing" | "member" | "viewer"; "invited_by_user_id"?: number; "accepted_by_user_id"?: number; "status": "pending" | "accepted" | "revoked" | "expired"; "delivery_status": "pending" | "sent" | "failed"; "expires_at": string; "delivered_at"?: string; "accepted_at"?: string; "created_at"?: string; "updated_at"?: string } }>> {
    return request(config, "GET", "/api/team-invitations/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/team-invitations/{token}/accept
   */
  postTeamInvitationsTokenAccept(input: { "token": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/team-invitations/{token}/accept", input ?? {}, [{"name":"token","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/team-members
   */
  getTeamMembers(options?: RequestOptions): Promise<ApiResult<{ "data": Array<{ "id": number; "uuid": string; "team_id": number; "user_id": number; "role": "owner" | "admin" | "billing" | "member" | "viewer"; "status": "active" | "suspended"; "created_at"?: string; "updated_at"?: string }> }>> {
    return request(config, "GET", "/api/team-members", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/team-members/{id}
   */
  getTeamMembersId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<{ "data": { "id": number; "uuid": string; "team_id": number; "user_id": number; "role": "owner" | "admin" | "billing" | "member" | "viewer"; "status": "active" | "suspended"; "created_at"?: string; "updated_at"?: string } }>> {
    return request(config, "GET", "/api/team-members/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/team/export
   */
  getTeamExport(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/api/team/export", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/team/security
   */
  getTeamSecurity(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/team/security", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /api/team/security
   */
  patchTeamSecurity(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/team/security", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/team/settings
   */
  getTeamSettings(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/team/settings", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /api/team/settings
   */
  patchTeamSettings(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/team/settings", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/teams
   */
  getTeams(options?: RequestOptions): Promise<ApiResult<{ "data": Array<{ "id": number; "uuid": string; "name"?: string; "description"?: string; "member_count"?: number; "status"?: string; "terms_version"?: string; "terms_accepted_at"?: string; "suspended_at"?: string; "suspension_reason"?: string; "usage_warnings"?: boolean; "require_two_factor"?: boolean; "default_project_id"?: number; "parent_team_id"?: number; "spend_cap_cents"?: number; "cap_behavior"?: string; "spend_alert_thresholds"?: string; "subaccount_quota"?: number; "subaccount_rate_per_second"?: number; "first_request_at"?: string; "created_at"?: string; "updated_at"?: string }> }>> {
    return request(config, "GET", "/api/teams", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/teams
   */
  postTeams(options?: RequestOptions): Promise<ApiResult<{ "data": { "id": number; "uuid": string; "name"?: string; "description"?: string; "member_count"?: number; "status"?: string; "terms_version"?: string; "terms_accepted_at"?: string; "suspended_at"?: string; "suspension_reason"?: string; "usage_warnings"?: boolean; "require_two_factor"?: boolean; "default_project_id"?: number; "parent_team_id"?: number; "spend_cap_cents"?: number; "cap_behavior"?: string; "spend_alert_thresholds"?: string; "subaccount_quota"?: number; "subaccount_rate_per_second"?: number; "first_request_at"?: string; "created_at"?: string; "updated_at"?: string } }>> {
    return request(config, "POST", "/api/teams", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/teams/{id}
   */
  getTeamsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<{ "data": { "id": number; "uuid": string; "name"?: string; "description"?: string; "member_count"?: number; "status"?: string; "terms_version"?: string; "terms_accepted_at"?: string; "suspended_at"?: string; "suspension_reason"?: string; "usage_warnings"?: boolean; "require_two_factor"?: boolean; "default_project_id"?: number; "parent_team_id"?: number; "spend_cap_cents"?: number; "cap_behavior"?: string; "spend_alert_thresholds"?: string; "subaccount_quota"?: number; "subaccount_rate_per_second"?: number; "first_request_at"?: string; "created_at"?: string; "updated_at"?: string } }>> {
    return request(config, "GET", "/api/teams/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /api/teams/{id}
   */
  deleteTeamsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<{ "data": { "id": number; "uuid": string; "name"?: string; "description"?: string; "member_count"?: number; "status"?: string; "terms_version"?: string; "terms_accepted_at"?: string; "suspended_at"?: string; "suspension_reason"?: string; "usage_warnings"?: boolean; "require_two_factor"?: boolean; "default_project_id"?: number; "parent_team_id"?: number; "spend_cap_cents"?: number; "cap_behavior"?: string; "spend_alert_thresholds"?: string; "subaccount_quota"?: number; "subaccount_rate_per_second"?: number; "first_request_at"?: string; "created_at"?: string; "updated_at"?: string } }>> {
    return request(config, "DELETE", "/api/teams/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/teams/{id}
   */
  patchTeamsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<{ "data": { "id": number; "uuid": string; "name"?: string; "description"?: string; "member_count"?: number; "status"?: string; "terms_version"?: string; "terms_accepted_at"?: string; "suspended_at"?: string; "suspension_reason"?: string; "usage_warnings"?: boolean; "require_two_factor"?: boolean; "default_project_id"?: number; "parent_team_id"?: number; "spend_cap_cents"?: number; "cap_behavior"?: string; "spend_alert_thresholds"?: string; "subaccount_quota"?: number; "subaccount_rate_per_second"?: number; "first_request_at"?: string; "created_at"?: string; "updated_at"?: string } }>> {
    return request(config, "PATCH", "/api/teams/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/teams/{id}/invitations
   */
  postTeamsIdInvitations(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/teams/{id}/invitations", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /api/teams/{id}/invitations/{invitationId}
   */
  deleteTeamsIdInvitationsInvitationId(input: { "id": string; "invitationId": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/teams/{id}/invitations/{invitationId}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"invitationId","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/teams/{id}/invitations/{invitationId}/resend
   */
  postTeamsIdInvitationsInvitationIdResend(input: { "id": string; "invitationId": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/teams/{id}/invitations/{invitationId}/resend", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"invitationId","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/teams/{id}/leave
   */
  postTeamsIdLeave(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/teams/{id}/leave", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /api/teams/{id}/members/{memberId}
   */
  deleteTeamsIdMembersMemberId(input: { "id": string; "memberId": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/teams/{id}/members/{memberId}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"memberId","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/teams/{id}/members/{memberId}
   */
  patchTeamsIdMembersMemberId(input: { "id": string; "memberId": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/teams/{id}/members/{memberId}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"memberId","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/teams/{id}/people
   */
  getTeamsIdPeople(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/teams/{id}/people", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/teams/{id}/switch
   */
  postTeamsIdSwitch(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/teams/{id}/switch", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/teams/{id}/transfer-ownership
   */
  postTeamsIdTransferOwnership(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/teams/{id}/transfer-ownership", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/themes/
   */
  getThemes(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/themes/", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/themes/
   */
  postThemes(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/themes/", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/themes/{slug}
   */
  getThemesSlug(input: { "slug": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/themes/{slug}", input ?? {}, [{"name":"slug","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /api/themes/{slug}
   */
  deleteThemesSlug(input: { "slug": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/themes/{slug}", input ?? {}, [{"name":"slug","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/themes/{slug}
   */
  patchThemesSlug(input: { "slug": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/themes/{slug}", input ?? {}, [{"name":"slug","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/themes/{slug}/vote
   */
  postThemesSlugVote(input: { "slug": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/themes/{slug}/vote", input ?? {}, [{"name":"slug","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/updates/files/{channel}/{target}/{version}/{file}
   */
  getUpdatesFilesChannelTargetVersionFile(input: { "channel": string; "target": string; "version": string; "file": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/updates/files/{channel}/{target}/{version}/{file}", input ?? {}, [{"name":"channel","in":"path","required":true},{"name":"target","in":"path","required":true},{"name":"version","in":"path","required":true},{"name":"file","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/updates/{platform}/{arch}
   */
  getUpdatesPlatformArch(input: { "platform": string; "arch": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/updates/{platform}/{arch}", input ?? {}, [{"name":"platform","in":"path","required":true},{"name":"arch","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/usage
   */
  getUsage(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/usage", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/usage/keys
   */
  getUsageKeys(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/usage/keys", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/usage/requests
   */
  getUsageRequests(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/usage/requests", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/users
   */
  getUsers(options?: RequestOptions): Promise<ApiResult<{ "data": Array<{ "id": number; "uuid": string; "name"?: string; "email"?: string; "avatar"?: string; "email_undeliverable_at"?: string; "email_undeliverable_reason"?: "bounce" | "complaint" | "manual"; "created_at"?: string; "updated_at"?: string }> }>> {
    return request(config, "GET", "/api/users", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/users
   */
  postUsers(options?: RequestOptions): Promise<ApiResult<{ "data": { "id": number; "uuid": string; "name"?: string; "email"?: string; "avatar"?: string; "email_undeliverable_at"?: string; "email_undeliverable_reason"?: "bounce" | "complaint" | "manual"; "created_at"?: string; "updated_at"?: string } }>> {
    return request(config, "POST", "/api/users", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/users/{id}
   */
  getUsersId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<{ "data": { "id": number; "uuid": string; "name"?: string; "email"?: string; "avatar"?: string; "email_undeliverable_at"?: string; "email_undeliverable_reason"?: "bounce" | "complaint" | "manual"; "created_at"?: string; "updated_at"?: string } }>> {
    return request(config, "GET", "/api/users/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/v1/usage
   */
  getV1Usage(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/v1/usage", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/webhooks/
   */
  getWebhooks(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/webhooks/", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/webhooks/
   */
  postWebhooks(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/webhooks/", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/webhooks/events
   */
  getWebhooksEvents(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/webhooks/events", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/webhooks/statushq
   */
  postWebhooksStatushq(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/webhooks/statushq", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/webhooks/{endpoint}
   */
  deleteWebhooksEndpoint(input: { "endpoint": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/webhooks/{endpoint}", input ?? {}, [{"name":"endpoint","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /api/webhooks/{endpoint}
   */
  patchWebhooksEndpoint(input: { "endpoint": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/api/webhooks/{endpoint}", input ?? {}, [{"name":"endpoint","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/webhooks/{endpoint}/deliveries
   */
  getWebhooksEndpointDeliveries(input: { "endpoint": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/webhooks/{endpoint}/deliveries", input ?? {}, [{"name":"endpoint","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/webhooks/{endpoint}/deliveries/{delivery}/redeliver
   */
  postWebhooksEndpointDeliveriesDeliveryRedeliver(input: { "endpoint": string; "delivery": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/webhooks/{endpoint}/deliveries/{delivery}/redeliver", input ?? {}, [{"name":"endpoint","in":"path","required":true},{"name":"delivery","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/webhooks/{endpoint}/rotate-secret
   */
  postWebhooksEndpointRotateSecret(input: { "endpoint": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/webhooks/{endpoint}/rotate-secret", input ?? {}, [{"name":"endpoint","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/webhooks/{endpoint}/test
   */
  postWebhooksEndpointTest(input: { "endpoint": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/webhooks/{endpoint}/test", input ?? {}, [{"name":"endpoint","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /auth/abilities
   */
  getAuthAbilities(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/auth/abilities", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /auth/magic-link
   */
  postAuthMagicLink(input: { body: { "email": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/auth/magic-link", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /auth/magic-link/consume
   */
  postAuthMagicLinkConsume(input: { body: { "token": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/auth/magic-link/consume", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /auth/oauth/clients
   */
  getAuthOauthClients(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/auth/oauth/clients", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /auth/oauth/clients
   */
  postAuthOauthClients(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/auth/oauth/clients", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /auth/oauth/clients/{id}
   */
  patchAuthOauthClientsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/auth/oauth/clients/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /auth/oauth/clients/{id}/disable
   */
  postAuthOauthClientsIdDisable(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/auth/oauth/clients/{id}/disable", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /auth/oauth/clients/{id}/rotate-secret
   */
  postAuthOauthClientsIdRotateSecret(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/auth/oauth/clients/{id}/rotate-secret", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /auth/oauth/connections
   */
  getAuthOauthConnections(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/auth/oauth/connections", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /auth/oauth/connections/{id}/disconnect
   */
  postAuthOauthConnectionsIdDisconnect(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/auth/oauth/connections/{id}/disconnect", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /auth/passkeys
   */
  getAuthPasskeys(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/auth/passkeys", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /auth/passkeys/authentication
   */
  postAuthPasskeysAuthentication(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/auth/passkeys/authentication", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /auth/passkeys/authentication/options
   */
  postAuthPasskeysAuthenticationOptions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/auth/passkeys/authentication/options", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /auth/passkeys/confirmation/options
   */
  postAuthPasskeysConfirmationOptions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/auth/passkeys/confirmation/options", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /auth/passkeys/registration
   */
  postAuthPasskeysRegistration(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/auth/passkeys/registration", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /auth/passkeys/registration/options
   */
  postAuthPasskeysRegistrationOptions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/auth/passkeys/registration/options", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /auth/passkeys/{id}
   */
  deleteAuthPasskeysId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/auth/passkeys/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /auth/passkeys/{id}
   */
  patchAuthPasskeysId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/auth/passkeys/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /auth/refresh
   */
  postAuthRefresh(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/auth/refresh", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /auth/token
   */
  postAuthToken(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/auth/token", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /auth/tokens
   */
  getAuthTokens(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/auth/tokens", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /auth/tokens/{id}
   */
  deleteAuthTokensId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/auth/tokens/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /compat/google/maps/api/geocode/json
   */
  getCompatGoogleMapsApiGeocodeJson(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/compat/google/maps/api/geocode/json", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /compat/google/maps/api/place/autocomplete/json
   */
  getCompatGoogleMapsApiPlaceAutocompleteJson(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/compat/google/maps/api/place/autocomplete/json", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /compat/google/maps/api/place/details/json
   */
  getCompatGoogleMapsApiPlaceDetailsJson(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/compat/google/maps/api/place/details/json", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /compat/mapbox/directions/v5/mapbox/{profile}/{coordinates}
   */
  getCompatMapboxDirectionsV5MapboxProfileCoordinates(input: { "profile": string; "coordinates": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/compat/mapbox/directions/v5/mapbox/{profile}/{coordinates}", input ?? {}, [{"name":"profile","in":"path","required":true},{"name":"coordinates","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /compat/mapbox/search/searchbox/v1/forward
   */
  getCompatMapboxSearchSearchboxV1Forward(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/compat/mapbox/search/searchbox/v1/forward", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /compat/mapbox/search/searchbox/v1/retrieve/{id}
   */
  getCompatMapboxSearchSearchboxV1RetrieveId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/compat/mapbox/search/searchbox/v1/retrieve/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /compat/mapbox/search/searchbox/v1/reverse
   */
  getCompatMapboxSearchSearchboxV1Reverse(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/compat/mapbox/search/searchbox/v1/reverse", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /compat/mapbox/search/searchbox/v1/suggest
   */
  getCompatMapboxSearchSearchboxV1Suggest(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/compat/mapbox/search/searchbox/v1/suggest", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /confirm-password
   */
  postConfirmPassword(input: { body: { "password": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/confirm-password", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /dashboard/activity
   */
  getDashboardActivity2(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/dashboard/activity", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /dashboard/buddy
   */
  getDashboardBuddy(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/dashboard/buddy", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /dashboard/health
   */
  getDashboardHealth2(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/dashboard/health", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /dashboard/home
   */
  getDashboardHome2(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/dashboard/home", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /dashboard/services
   */
  getDashboardServices(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/dashboard/services", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /dashboard/settings
   */
  getDashboardSettings(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/dashboard/settings", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /dashboard/stats
   */
  getDashboardStats2(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/dashboard/stats", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /deployments/
   */
  getDeployments(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/deployments/", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /deployments/
   */
  postDeployments(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/deployments/", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /deployments/avg-time
   */
  getDeploymentsAvgTime(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/deployments/avg-time", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /deployments/count
   */
  getDeploymentsCount(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/deployments/count", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /deployments/preview
   */
  postDeploymentsPreview(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/deployments/preview", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /deployments/recent
   */
  getDeploymentsRecent(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/deployments/recent", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /deployments/script
   */
  getDeploymentsScript(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/deployments/script", {}, [], null, "application/json", [], options)
  },

  /**
   * PUT /deployments/script
   */
  putDeploymentsScript(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PUT", "/deployments/script", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /deployments/terminal
   */
  getDeploymentsTerminal(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/deployments/terminal", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /disable-two-factor
   */
  postDisableTwoFactor(input: { body: { "password": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/disable-two-factor", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * email.change
   */
  emailChange(input: { "token": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/email/change/{token}", input ?? {}, [{"name":"token","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * email.resend
   */
  emailResend(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/email/verification-notification", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /enable-two-factor
   */
  postEnableTwoFactor(input: { body: { "code": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/enable-two-factor", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /generate-authentication-options
   */
  getGenerateAuthenticationOptions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/generate-authentication-options", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /generate-registration-options
   */
  getGenerateRegistrationOptions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/generate-registration-options", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /generate-two-factor-secret
   */
  postGenerateTwoFactorSecret(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/generate-two-factor-secret", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /infrastructure/cloud
   */
  getInfrastructureCloud(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/infrastructure/cloud", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /infrastructure/dns
   */
  getInfrastructureDns(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/infrastructure/dns", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /infrastructure/environment
   */
  getInfrastructureEnvironment(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/infrastructure/environment", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /infrastructure/insights
   */
  getInfrastructureInsights(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/infrastructure/insights", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /infrastructure/logs
   */
  getInfrastructureLogs(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/infrastructure/logs", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /infrastructure/mailboxes
   */
  getInfrastructureMailboxes(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/infrastructure/mailboxes", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /infrastructure/permissions
   */
  getInfrastructurePermissions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/infrastructure/permissions", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /infrastructure/servers
   */
  getInfrastructureServers(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/infrastructure/servers", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /integrations/shopify/install
   */
  postIntegrationsShopifyInstall(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/integrations/shopify/install", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /integrations/shopify/uninstall
   */
  postIntegrationsShopifyUninstall(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/integrations/shopify/uninstall", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /jobs/
   */
  getJobs(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/jobs/", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /jobs/stats
   */
  getJobsStats(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/jobs/stats", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /jobs/{id}/retry
   */
  postJobsIdRetry(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/jobs/{id}/retry", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /library/components
   */
  getLibraryComponents(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/library/components", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /library/components
   */
  postLibraryComponents(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/library/components", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /library/components/downloads
   */
  getLibraryComponentsDownloads(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/library/components/downloads", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /library/dependencies
   */
  getLibraryDependencies(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/library/dependencies", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /library/downloads
   */
  getLibraryDownloads(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/library/downloads", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /library/functions
   */
  getLibraryFunctions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/library/functions", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /library/functions
   */
  postLibraryFunctions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/library/functions", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /library/functions/downloads
   */
  getLibraryFunctionsDownloads(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/library/functions/downloads", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /library/packages
   */
  getLibraryPackages(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/library/packages", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /library/releases
   */
  getLibraryReleases(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/library/releases", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /library/releases/avg-time
   */
  getLibraryReleasesAvgTime(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/library/releases/avg-time", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /library/releases/count
   */
  getLibraryReleasesCount(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/library/releases/count", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /locale/{locale}
   */
  getLocaleLocale(input: { "locale": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/locale/{locale}", input ?? {}, [{"name":"locale","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /login
   */
  postLogin(input: { body: { "email": string; "password": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/login", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /logout
   */
  postLogout(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/logout", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /logout-all
   */
  postLogoutAll(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/logout-all", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /me
   */
  getMe(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/me", {}, [], null, "application/json", [], options)
  },

  /**
   * PATCH /me
   */
  patchMe(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/me", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /me/data-export
   */
  getMeDataExport(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/me/data-export", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /me/email
   */
  postMeEmail(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/me/email", {}, [], null, "application/json", [], options)
  },

  /**
   * PUT /me/password
   */
  putMePassword(input: { body: { "current_password": string; "password": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PUT", "/me/password", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /me/sessions
   */
  getMeSessions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/me/sessions", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /me/sessions/{id}
   */
  deleteMeSessionsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/me/sessions/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /me/social-accounts
   */
  getMeSocialAccounts(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/me/social-accounts", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /me/social-accounts/{id}
   */
  deleteMeSocialAccountsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/me/social-accounts/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /me/teams
   */
  getMeTeams(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/me/teams", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /models/
   */
  getModels(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/models/", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /models/subscriber-count
   */
  getModelsSubscriberCount(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/models/subscriber-count", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /models/user-count
   */
  getModelsUserCount(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/models/user-count", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /oauth/authorize
   */
  getOauthAuthorize(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/oauth/authorize", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /oauth/authorize
   */
  postOauthAuthorize(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/oauth/authorize", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /oauth/introspect
   */
  postOauthIntrospect(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/oauth/introspect", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /oauth/revoke
   */
  postOauthRevoke(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/oauth/revoke", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /oauth/token
   */
  postOauthToken(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/oauth/token", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /password/forgot
   */
  postPasswordForgot(input: { body: { "email": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/password/forgot", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /password/reset
   */
  postPasswordReset(input: { body: { "email": string; "token": string; "password": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/password/reset", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /password/verify-token
   */
  postPasswordVerifyToken(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/password/verify-token", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /payments/cancel-subscription/{id}
   */
  postPaymentsCancelSubscriptionId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/payments/cancel-subscription/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /payments/checkout/{id}
   */
  postPaymentsCheckoutId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/payments/checkout/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /payments/create-invoice-subscription/{id}
   */
  postPaymentsCreateInvoiceSubscriptionId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/payments/create-invoice-subscription/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /payments/create-payment-intent/{id}
   */
  postPaymentsCreatePaymentIntentId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/payments/create-payment-intent/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /payments/create-setup-intent/{id}
   */
  postPaymentsCreateSetupIntentId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/payments/create-setup-intent/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /payments/create-subscription/{id}
   */
  postPaymentsCreateSubscriptionId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/payments/create-subscription/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /payments/default-payment-method/{id}
   */
  getPaymentsDefaultPaymentMethodId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/payments/default-payment-method/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /payments/delete-payment-method/{id}
   */
  deletePaymentsDeletePaymentMethodId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/payments/delete-payment-method/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /payments/fetch-active-subscription/{id}
   */
  getPaymentsFetchActiveSubscriptionId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/payments/fetch-active-subscription/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /payments/fetch-customer/{id}
   */
  getPaymentsFetchCustomerId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/payments/fetch-customer/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /payments/fetch-product/{id}
   */
  getPaymentsFetchProductId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/payments/fetch-product/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /payments/fetch-transaction-history/{id}
   */
  getPaymentsFetchTransactionHistoryId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/payments/fetch-transaction-history/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /payments/fetch-user-subscriptions/{id}
   */
  getPaymentsFetchUserSubscriptionsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/payments/fetch-user-subscriptions/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /payments/payment-method/{id}
   */
  postPaymentsPaymentMethodId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/payments/payment-method/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /payments/payment-methods/{id}
   */
  getPaymentsPaymentMethodsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/payments/payment-methods/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /payments/set-default-payment-method/{id}
   */
  postPaymentsSetDefaultPaymentMethodId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/payments/set-default-payment-method/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /payments/store-transaction/{id}
   */
  postPaymentsStoreTransactionId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/payments/store-transaction/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PATCH /payments/update-customer/{id}
   */
  patchPaymentsUpdateCustomerId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PATCH", "/payments/update-customer/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * PUT /payments/update-default-payment-method/{id}
   */
  putPaymentsUpdateDefaultPaymentMethodId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "PUT", "/payments/update-default-payment-method/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /payments/update-subscription/{id}
   */
  postPaymentsUpdateSubscriptionId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/payments/update-subscription/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /payments/user-default-payment-method/{id}
   */
  postPaymentsUserDefaultPaymentMethodId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/payments/user-default-payment-method/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /queue/batches
   */
  getQueueBatches(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/queue/batches", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /queue/batches/{id}
   */
  getQueueBatchesId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/queue/batches/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /queue/batches/{id}/cancel
   */
  postQueueBatchesIdCancel(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/queue/batches/{id}/cancel", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /queue/dlq
   */
  getQueueDlq(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/queue/dlq", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /queue/dlq
   */
  deleteQueueDlq(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/queue/dlq", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /queue/dlq/{id}/retry
   */
  postQueueDlqIdRetry(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/queue/dlq/{id}/retry", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * DELETE /queue/failed
   */
  deleteQueueFailed(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/queue/failed", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /queue/failed/{id}
   */
  deleteQueueFailedId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/queue/failed/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /queue/metrics
   */
  getQueueMetrics(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/queue/metrics", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /queue/pause
   */
  postQueuePause(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/queue/pause", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /queue/quarantine
   */
  getQueueQuarantine(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/queue/quarantine", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /queue/quarantine
   */
  postQueueQuarantine(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/queue/quarantine", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /queue/quarantine/{jobName}
   */
  deleteQueueQuarantineJobName(input: { "jobName": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/queue/quarantine/{jobName}", input ?? {}, [{"name":"jobName","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /queue/resume
   */
  postQueueResume(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/queue/resume", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /queue/retry-failed
   */
  postQueueRetryFailed(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/queue/retry-failed", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /queue/stats
   */
  getQueueStats(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/queue/stats", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /queue/workers
   */
  getQueueWorkers(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/queue/workers", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /queues/
   */
  getQueues(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/queues/", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /realtime/stats
   */
  getRealtimeStats(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/realtime/stats", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /realtime/websockets
   */
  getRealtimeWebsockets(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/realtime/websockets", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /referrals
   */
  getReferrals(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/referrals", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /referrals/code
   */
  postReferralsCode(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/referrals/code", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /register
   */
  postRegister(input: { body: { "email": string; "password": string; "name": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/register", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /releases/
   */
  getReleases(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/releases/", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /releases/stats
   */
  getReleasesStats(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/releases/stats", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /robots.txt
   */
  getRobotsTxt(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/robots.txt", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /sitemap.xml
   */
  getSitemapXml(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/sitemap.xml", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /two-factor
   */
  getTwoFactor(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/two-factor", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /two-factor/recovery-codes
   */
  postTwoFactorRecoveryCodes(input: { body: { "code": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/two-factor/recovery-codes", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /v1/
   */
  getV1(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/accounts
   */
  getV1Accounts(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/accounts", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/accounts
   */
  postV1Accounts(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/accounts", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/accounts/usage
   */
  getV1AccountsUsage(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/accounts/usage", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * DELETE /v1/accounts/{id}
   */
  deleteV1AccountsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "DELETE", "/v1/accounts/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * PATCH /v1/accounts/{id}
   */
  patchV1AccountsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "PATCH", "/v1/accounts/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/accounts/{id}/keys
   */
  getV1AccountsIdKeys(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/accounts/{id}/keys", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/accounts/{id}/keys
   */
  postV1AccountsIdKeys(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/accounts/{id}/keys", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * DELETE /v1/accounts/{id}/keys/{keyId}
   */
  deleteV1AccountsIdKeysKeyId(input: { "id": string; "keyId": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "DELETE", "/v1/accounts/{id}/keys/{keyId}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"keyId","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/accounts/{id}/suspend
   */
  postV1AccountsIdSuspend(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/accounts/{id}/suspend", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/accounts/{id}/unsuspend
   */
  postV1AccountsIdUnsuspend(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/accounts/{id}/unsuspend", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/attribution
   */
  getV1Attribution(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/attribution", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/autocomplete.js
   */
  getV1AutocompleteJs(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/autocomplete.js", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/autocomplete/{version}
   */
  getV1AutocompleteVersion(input: { "version": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/autocomplete/{version}", input ?? {}, [{"name":"version","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/batch
   */
  postV1Batch(options?: RequestOptions): Promise<ApiResult<Record<string, unknown> | null>> {
    return request(config, "POST", "/v1/batch", {}, [], null, "application/json, application/problem+json", [], options)
  },

  /**
   * GET /v1/batch/{id}
   */
  getV1BatchId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/batch/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * DELETE /v1/batch/{id}
   */
  deleteV1BatchId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown> | null>> {
    return request(config, "DELETE", "/v1/batch/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json, application/problem+json", [], options)
  },

  /**
   * GET /v1/batch/{id}/results
   */
  getV1BatchIdResults(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/batch/{id}/results", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/boundaries
   */
  getV1Boundaries(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/boundaries", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/boundaries/{id}
   */
  getV1BoundariesId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/boundaries/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/boundaries/{id}/geojson
   */
  getV1BoundariesIdGeojson(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/boundaries/{id}/geojson", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/categories
   */
  getV1Categories(input?: { "language"?: string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/categories", input ?? {}, [{"name":"language","in":"query","required":false}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/datasets
   */
  getV1Datasets(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/datasets", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/datasets
   */
  postV1Datasets(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/datasets", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/datasets/{id}
   */
  getV1DatasetsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/datasets/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * DELETE /v1/datasets/{id}
   */
  deleteV1DatasetsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "DELETE", "/v1/datasets/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * PATCH /v1/datasets/{id}
   */
  patchV1DatasetsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "PATCH", "/v1/datasets/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/datasets/{id}/export
   */
  getV1DatasetsIdExport(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/datasets/{id}/export", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/datasets/{id}/features
   */
  getV1DatasetsIdFeatures(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/datasets/{id}/features", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/datasets/{id}/features
   */
  postV1DatasetsIdFeatures(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/datasets/{id}/features", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/datasets/{id}/features/{featureId}
   */
  getV1DatasetsIdFeaturesFeatureId(input: { "id": string; "featureId": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/datasets/{id}/features/{featureId}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"featureId","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * PUT /v1/datasets/{id}/features/{featureId}
   */
  putV1DatasetsIdFeaturesFeatureId(input: { "id": string; "featureId": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "PUT", "/v1/datasets/{id}/features/{featureId}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"featureId","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * DELETE /v1/datasets/{id}/features/{featureId}
   */
  deleteV1DatasetsIdFeaturesFeatureId(input: { "id": string; "featureId": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "DELETE", "/v1/datasets/{id}/features/{featureId}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"featureId","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/datasets/{id}/import
   */
  postV1DatasetsIdImport(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/datasets/{id}/import", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/directions
   */
  getV1Directions(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/directions", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/directions
   */
  postV1Directions(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/directions", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/elevation
   */
  getV1Elevation(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/elevation", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/elevation
   */
  postV1Elevation(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/elevation", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/exports
   */
  postV1Exports(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/exports", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/exports/{id}
   */
  getV1ExportsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/exports/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/exports/{id}/download
   */
  getV1ExportsIdDownload(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/exports/{id}/download", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/extracts
   */
  postV1Extracts(options?: RequestOptions): Promise<ApiResult<Record<string, unknown> | null>> {
    return request(config, "POST", "/v1/extracts", {}, [], null, "application/json, application/problem+json", [], options)
  },

  /**
   * GET /v1/extracts/{id}
   */
  getV1ExtractsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/extracts/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/extracts/{id}/download
   */
  getV1ExtractsIdDownload(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/extracts/{id}/download", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/feedback
   */
  postV1Feedback(options?: RequestOptions): Promise<ApiResult<Record<string, unknown> | null>> {
    return request(config, "POST", "/v1/feedback", {}, [], null, "application/json, application/problem+json", [], options)
  },

  /**
   * GET /v1/fonts/{fontstack}/{range}
   */
  getV1FontsFontstackRange(input: { "fontstack": string; "range": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/fonts/{fontstack}/{range}", input ?? {}, [{"name":"fontstack","in":"path","required":true},{"name":"range","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/geocode/bulk
   */
  postV1GeocodeBulk(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/geocode/bulk", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/geofences
   */
  getV1Geofences(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/geofences", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/geofences
   */
  postV1Geofences(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/geofences", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/geofences/evaluate
   */
  postV1GeofencesEvaluate(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/geofences/evaluate", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/geofences/{id}
   */
  getV1GeofencesId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/geofences/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * DELETE /v1/geofences/{id}
   */
  deleteV1GeofencesId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "DELETE", "/v1/geofences/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * PATCH /v1/geofences/{id}
   */
  patchV1GeofencesId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "PATCH", "/v1/geofences/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/geofences/{id}/states
   */
  getV1GeofencesIdStates(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/geofences/{id}/states", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/ip
   */
  getV1Ip(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/ip", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/ip/{address}
   */
  getV1IpAddress(input: { "address": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/ip/{address}", input ?? {}, [{"name":"address","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/isochrone
   */
  getV1Isochrone(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/isochrone", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/match
   */
  postV1Match(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/match", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/matrix
   */
  postV1Matrix(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/matrix", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/mcp
   */
  postV1Mcp(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/mcp", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/openapi.json
   */
  getV1OpenapiJson(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/openapi.json", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/optimize
   */
  postV1Optimize(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/optimize", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/overlays/
   */
  getV1Overlays(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/overlays/", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/overlays/
   */
  postV1Overlays(options?: RequestOptions): Promise<ApiResult<Record<string, unknown> | null>> {
    return request(config, "POST", "/v1/overlays/", {}, [], null, "application/json, application/problem+json", [], options)
  },

  /**
   * POST /v1/overlays/import
   */
  postV1OverlaysImport(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/overlays/import", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * DELETE /v1/overlays/{id}
   */
  deleteV1OverlaysId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown> | null>> {
    return request(config, "DELETE", "/v1/overlays/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json, application/problem+json", [], options)
  },

  /**
   * PATCH /v1/overlays/{id}
   */
  patchV1OverlaysId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "PATCH", "/v1/overlays/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/postcodes/{country}/{code}
   */
  getV1PostcodesCountryCode(input: { "country": string; "code": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/postcodes/{country}/{code}", input ?? {}, [{"name":"country","in":"path","required":true},{"name":"code","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/retrieve/{id}
   */
  getV1RetrieveId(input: { "id": string; "session_token"?: string; "language"?: string; "include"?: string; "format"?: string; "fields"?: string }, options?: RequestOptions): Promise<ApiResult<{ "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> }>> {
    return request(config, "GET", "/v1/retrieve/{id}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"session_token","in":"query","required":false},{"name":"language","in":"query","required":false},{"name":"include","in":"query","required":false},{"name":"format","in":"query","required":false},{"name":"fields","in":"query","required":false}], null, "application/json, application/problem+json", [], options)
  },

  /**
   * GET /v1/reverse
   */
  getV1Reverse(input?: { "lat"?: number; "lng"?: number; "radius"?: string; "language"?: string; "types"?: string; "categories"?: string; "limit"?: string; "include"?: string; "format"?: string; "fields"?: string }, options?: RequestOptions): Promise<ApiResult<{ "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> }>> {
    return request(config, "GET", "/v1/reverse", input ?? {}, [{"name":"lat","in":"query","required":false},{"name":"lng","in":"query","required":false},{"name":"radius","in":"query","required":false},{"name":"language","in":"query","required":false},{"name":"types","in":"query","required":false},{"name":"categories","in":"query","required":false},{"name":"limit","in":"query","required":false},{"name":"include","in":"query","required":false},{"name":"format","in":"query","required":false},{"name":"fields","in":"query","required":false}], null, "application/json, application/problem+json", [], options)
  },

  /**
   * GET /v1/search
   */
  getV1Search(input?: { "q"?: string; "proximity"?: string; "lat"?: string; "lng"?: string; "bbox"?: string; "countries"?: string; "language"?: string; "types"?: string; "categories"?: string; "limit"?: string; "include"?: string; "debug"?: string; "format"?: string; "fields"?: string }, options?: RequestOptions): Promise<ApiResult<{ "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> }>> {
    return request(config, "GET", "/v1/search", input ?? {}, [{"name":"q","in":"query","required":false},{"name":"proximity","in":"query","required":false},{"name":"lat","in":"query","required":false},{"name":"lng","in":"query","required":false},{"name":"bbox","in":"query","required":false},{"name":"countries","in":"query","required":false},{"name":"language","in":"query","required":false},{"name":"types","in":"query","required":false},{"name":"categories","in":"query","required":false},{"name":"limit","in":"query","required":false},{"name":"include","in":"query","required":false},{"name":"debug","in":"query","required":false},{"name":"format","in":"query","required":false},{"name":"fields","in":"query","required":false}], null, "application/json, application/problem+json", [], options)
  },

  /**
   * GET /v1/sprites/{version}/{file}
   */
  getV1SpritesVersionFile(input: { "version": string; "file": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/sprites/{version}/{file}", input ?? {}, [{"name":"version","in":"path","required":true},{"name":"file","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/static/{style}/{position}/{size}
   */
  getV1StaticStylePositionSize(input: { "style": string; "position": string; "size": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/static/{style}/{position}/{size}", input ?? {}, [{"name":"style","in":"path","required":true},{"name":"position","in":"path","required":true},{"name":"size","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/styles
   */
  getV1Styles(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/styles", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/styles/{owner}/{spec}
   */
  getV1StylesOwnerSpec(input: { "owner": string; "spec": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/styles/{owner}/{spec}", input ?? {}, [{"name":"owner","in":"path","required":true},{"name":"spec","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/styles/{spec}
   */
  getV1StylesSpec(input: { "spec": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/styles/{spec}", input ?? {}, [{"name":"spec","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/suggest
   */
  getV1Suggest(input?: { "q"?: string; "proximity"?: string; "lat"?: string; "lng"?: string; "bbox"?: string; "countries"?: string; "language"?: string; "types"?: string; "categories"?: string; "limit"?: string; "session_token"?: string; "debug"?: string; "format"?: string; "fields"?: string }, options?: RequestOptions): Promise<ApiResult<{ "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> }>> {
    return request(config, "GET", "/v1/suggest", input ?? {}, [{"name":"q","in":"query","required":false},{"name":"proximity","in":"query","required":false},{"name":"lat","in":"query","required":false},{"name":"lng","in":"query","required":false},{"name":"bbox","in":"query","required":false},{"name":"countries","in":"query","required":false},{"name":"language","in":"query","required":false},{"name":"types","in":"query","required":false},{"name":"categories","in":"query","required":false},{"name":"limit","in":"query","required":false},{"name":"session_token","in":"query","required":false},{"name":"debug","in":"query","required":false},{"name":"format","in":"query","required":false},{"name":"fields","in":"query","required":false}], null, "application/json, application/problem+json", [], options)
  },

  /**
   * GET /v1/terrain.json
   */
  getV1TerrainJson(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/terrain.json", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/tilequery/{coordinates}
   */
  getV1TilequeryCoordinates(input: { "coordinates": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/tilequery/{coordinates}", input ?? {}, [{"name":"coordinates","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/tiles.json
   */
  getV1TilesJson(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/tiles.json", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/tilesets
   */
  postV1Tilesets(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/tilesets", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/tilesets/{id}
   */
  getV1TilesetsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/tilesets/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * DELETE /v1/tilesets/{id}
   */
  deleteV1TilesetsId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "DELETE", "/v1/tilesets/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/tilesets/{id}/tiles.json
   */
  getV1TilesetsIdTilesJson(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/tilesets/{id}/tiles.json", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/tilesets/{id}/v{version}/{z}/{x}/{y}
   */
  getV1TilesetsIdVVersionZXY(input: { "id": string; "version": string; "z": string; "x": string; "y": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/tilesets/{id}/v{version}/{z}/{x}/{y}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"version","in":"path","required":true},{"name":"z","in":"path","required":true},{"name":"x","in":"path","required":true},{"name":"y","in":"path","required":true}], null, "application/problem+json", [], options)
  },

  /**
   * GET /v1/timezone
   */
  getV1Timezone(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/timezone", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/tokens
   */
  postV1Tokens(options?: RequestOptions): Promise<ApiResult<Record<string, unknown> | null>> {
    return request(config, "POST", "/v1/tokens", {}, [], null, "application/json, application/problem+json", [], options)
  },

  /**
   * GET /v1/usage
   */
  getV1Usage2(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "GET", "/v1/usage", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/verify
   */
  postV1Verify(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/verify", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /v1/verify/bulk
   */
  postV1VerifyBulk(options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "POST", "/v1/verify/bulk", {}, [], null, "application/problem+json", [], options)
  },

  /**
   * POST /verify-authentication
   */
  postVerifyAuthentication(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/verify-authentication", {}, [], null, "application/json", [], options)
  },

  /**
   * email.verify
   */
  emailVerify(input: { "id": string; "token": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/verify-email/{id}/{token}", input ?? {}, [{"name":"id","in":"path","required":true},{"name":"token","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /verify-registration
   */
  postVerifyRegistration(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/verify-registration", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /verify-two-factor-login
   */
  postVerifyTwoFactorLogin(input: { body: { "challenge_token": string; "code": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/verify-two-factor-login", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /webhooks/email/commshq
   */
  postWebhooksEmailCommshq(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/webhooks/email/commshq", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /webhooks/email/mailgun
   */
  postWebhooksEmailMailgun(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/webhooks/email/mailgun", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /webhooks/email/postmark
   */
  postWebhooksEmailPostmark(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/webhooks/email/postmark", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /webhooks/email/postshiba
   */
  postWebhooksEmailPostshiba(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/webhooks/email/postshiba", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /webhooks/email/sendgrid
   */
  postWebhooksEmailSendgrid(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/webhooks/email/sendgrid", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /webhooks/email/ses
   */
  postWebhooksEmailSes(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/webhooks/email/ses", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /webhooks/payments
   */
  postWebhooksPayments(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/webhooks/payments", {}, [], null, "application/json", [], options)
  },
  }
}
export type Client = ReturnType<typeof createClient>
