/** Generated from OpenAPI. Do not edit; run buddy generate:openapi. */

export interface paths {
  "/.well-known/jwks.json": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/.well-known/oauth-authorization-server": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/.well-known/openid-configuration": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/_stacks/email/unsubscribe/{token}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "token": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "token": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/_stacks/mail/preview": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/_stacks/mail/preview/{name}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "name": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/_stacks/mail/preview/{name}/raw": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "name": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/ai/ask": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "question": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/ai/complete": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/ai/summary": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "text": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/account/notifications": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/abuse": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/abuse/keys/{key}/reinstate": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "key": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/abuse/keys/{key}/unthrottle": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "key": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/attention": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/builds": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/builds/{build}/cancel": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "build": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/builds/{build}/resume": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "build": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/builds/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: never }
      "403": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/corrections": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/corrections/{id}/review": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/coverage": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/customers": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/customers/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/customers/{id}/grants": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/customers/{id}/grants/{grant}/revoke": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "grant": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/customers/{id}/keys/{key}/revoke": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "key": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/customers/{id}/suspend": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/customers/{id}/trial": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/customers/{id}/unsuspend": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/customers/{id}/usage": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/dogfood": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/flags": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/flags/{flag}/rollout": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "flag": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/flags/{flag}/rollout/clear": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "flag": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/flags/{flag}/teams/{id}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "flag": string; "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/flags/{flag}/teams/{id}/reset": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "flag": string; "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/instances": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/instances/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/release": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/release/rollback": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/sources": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/sources/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: never }
      "403": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/admin/tile-health": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/alerts/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/alerts/{id}/read": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/analytics/blog": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/analytics/browsers": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/analytics/countries": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/analytics/devices": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/analytics/events": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/analytics/marketing": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/analytics/pages": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/analytics/referrers": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/analytics/web": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/audit-log": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/audit-log/actors": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/audit-log/export": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/auth/impersonation/status": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/auth/impersonation/stop": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/batches": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/batches/{id}/results": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/billing/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/billing/account": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/billing/address/suggest": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/billing/cancel": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/billing/checkout": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "plan": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/billing/details": {
    get?: never
    put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/billing/invoices": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/billing/invoices/upcoming": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/billing/plan": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "plan": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/billing/plan/preview": {
    get: {
    parameters: {
      query: { "plan": string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/billing/portal": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/billing/resume": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/billing/sla": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/billing/spend-cap/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/changelog/feed.xml": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/cli/connect": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/cli/connect/{code}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "code": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/cli/connect/{code}/approve": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "code": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/cli/connect/{code}/describe": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "code": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/client-errors": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/contact": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/coverage-qa.schema.json": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "304": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/coverage.geojson": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "304": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/coverage.json": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "304": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/coverage.schema.json": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "304": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/coverage/{country}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "country": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "304": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/csrf-token": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/activity": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/analytics/marketing": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/analytics/web": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/auth/me": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/billing": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/blog": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/blog/{slug}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/buddy/chat": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/buddy/chat/clear": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/ci/repos/{owner}/{name}/runs": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "owner": string; "name": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/ci/repos/{owner}/{name}/runs/{runId}/jobs": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "owner": string; "name": string; "runId": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/ci/runner-history": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/ci/status": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/cloud": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/data/activity": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/data/subscribers": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/data/teams": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/data/users": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/deployments": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/deployments/avg-time": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/deployments/count": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/deployments/preview": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/deployments/recent": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/deployments/rollback": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/deployments/rollback/preview": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/deployments/script": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/deployments/terminal": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/deployments/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/dns": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/email/activity": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/email/captured": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/email/captured/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/email/inbox": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/email/inbox/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/email/inbox/{id}/attachments/{attachmentId}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "attachmentId": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/email/preferences": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/email/read": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/email/send": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "to": string; "subject": string; "body": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/email/stats": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/email/unread": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/environment": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/event-metrics": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/files": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/files/directories": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/files/duplicates": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/files/favorite": {
    get?: never
    put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/files/inspect": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/files/reprocess": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/files/tags": {
    get?: never
    put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/files/transform": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/files/uploads": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/files/visibility": {
    get?: never
    put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/health": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/home": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/insights": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/jobs": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/jobs/definitions": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/jobs/stats": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/jobs/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/jobs/{id}/retry": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/kanban/boards": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/kanban/boards/reorder": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/kanban/boards/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/kanban/cards": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/kanban/cards/reorder": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/kanban/cards/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/kanban/cards/{id}/assignees": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/kanban/cards/{id}/comments": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/kanban/cards/{id}/labels": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/kanban/columns": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/kanban/columns/reorder": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/kanban/columns/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/kanban/comments/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/kanban/labels": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/kanban/labels/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/kanban/users": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/library/components": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/library/dependencies": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/library/functions": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/library/packages": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/logs": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/mail-settings": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/mailboxes": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/markdown": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/marketing/campaigns": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/marketing/campaigns/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/marketing/campaigns/{id}/cancel": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/marketing/campaigns/{id}/schedule": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/marketing/campaigns/{id}/send": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/marketing/lists": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/marketing/lists/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/marketing/social-posts": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/marketing/social-posts/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/marketplace": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/marketplace/checkout": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/marketplace/install": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/marketplace/verify-license": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/models": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/models/{dashboardModel}/{id}/actions/{dashboardAction}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "dashboardModel": string; "id": string; "dashboardAction": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/models/{slug}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/models/{slug}/export": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/models/{slug}/options": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/models/{slug}/uploads": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/models/{slug}/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string; "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string; "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/models/{slug}/{id}/related": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string; "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/models/{slug}/{id}/save": {
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string; "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/monitoring/errors": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/monitoring/errors/group": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/monitoring/errors/ignore": {
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/monitoring/errors/resolve": {
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/monitoring/errors/stats": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/monitoring/errors/timeline": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/monitoring/errors/unresolve": {
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/monitoring/errors/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/notification-deliveries": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/notification-deliveries/history": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/notification-deliveries/overview": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/notification-deliveries/{id}/retry": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/onboarding/app": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/audit": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/audit/application": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/changes": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/changes/releases/{id}/decision": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/incidents": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/incidents/{id}": {
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/operations/migrations": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/migrations/apply": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/migrations/reconcile": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/recovery": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/recovery/destinations": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/recovery/destinations/{id}/test": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/recovery/points/{id}/protection": {
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/operations/recovery/points/{id}/restore": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/recovery/points/{id}/verify": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/recovery/policies": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/recovery/policies/{id}/run": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/recovery/retention": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/scheduler": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/operations/scheduler/{name}": {
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "name": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/operations/scheduler/{name}/run": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "name": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/page-builder": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/page-builder/generate": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/page-builder/save": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/preferences": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/queries": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queries/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/batches": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/batches/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/batches/{id}/cancel": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/dlq": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/dlq/{id}/retry": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/failed": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/failed/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/metrics": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/pause": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/quarantine": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/quarantine/{jobName}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "jobName": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/resume": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/retry-failed": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/stats": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/queue/workers": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/rbac/permissions": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/rbac/permissions/{name}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "name": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/rbac/roles": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/rbac/roles/{name}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "name": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/rbac/roles/{name}/permissions": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "name": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "name": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/rbac/users": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/rbac/users/{id}/roles": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/realtime": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/releases": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/remote/commands": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/remote/run": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/remote/terminals": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/remote/terminals/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/remote/terminals/{id}/input": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/remote/terminals/{id}/resize": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/remote/terminals/{id}/stream": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/requests": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/search": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/search-engine": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/security/compliance": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/security/compliance/evidence": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/security/quarantine": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/security/quarantine/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/security/quarantine/{id}/restore": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/serverless": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/servers": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/servers/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/setup": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "name": string; "email": string; "password": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/setup/validate": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/sidebar-order": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { [key: string]: unknown } } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
      "503": { content: never }
    }
  }
    put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "order": Record<string, unknown>; "scope": string } } }
    responses: {
      "200": { content: { "application/json": { [key: string]: unknown } } }
      "401": { content: never }
      "403": { content: never }
      "409": { content: never }
      "422": { content: never }
      "500": { content: never }
      "503": { content: never }
    }
  }
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/source/actions": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/source/commands": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/source/commands/run": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/stats": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/teams/{id}/invitations": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/teams/{id}/invitations/{invitationId}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "invitationId": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/teams/{id}/invitations/{invitationId}/resend": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "invitationId": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/teams/{id}/members/{memberId}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "memberId": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "memberId": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/teams/{id}/people": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/users/invitations": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/webhooks/deliveries/{id}/redeliver": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/webhooks/endpoints": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/webhooks/endpoints/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/dashboard/webhooks/endpoints/{id}/deliveries": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/webhooks/endpoints/{id}/rotate": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/webhooks/endpoints/{id}/test": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dashboard/webhooks/events": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/data/activity": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/data/subscribers": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/data/teams": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/data/users": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dev/emails": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/dev/emails/{name}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "name": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/devices/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/devices/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/email/confirm": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/email/subscribe": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/email/unsubscribe": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/feedback/{token}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "token": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/health/backup": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
      "503": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/health/data": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
      "503": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/health/search/eu": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/health/search/na": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/health/tiles": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
      "503": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/internal/release/prepare": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/internal/release/rollback": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/internal/release/switch": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/internal/replica/invalidate": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/legal/terms/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/legal/terms/accept": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "version": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/marketing/campaigns": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/marketing/lists": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/marketing/social-posts": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/me": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "password"?: string; "code"?: string; "ceremony"?: string; "credential"?: Record<string, unknown> } } }
    responses: {
      "200": { content: { "application/json": { "deleted": boolean } } }
      "401": { content: never }
      "403": { content: never }
      "409": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/monitoring/errors": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/monitoring/errors/group": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/monitoring/errors/ignore": {
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/monitoring/errors/resolve": {
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/monitoring/errors/stats": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/monitoring/errors/timeline": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/monitoring/errors/unresolve": {
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/monitoring/errors/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/newsletter/webhooks/{provider}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "provider": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/notifications/dashboard": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/notifications/email": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/notifications/history": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/notifications/sms": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/ops/alarms": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/overlays/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/overlays/import": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/overlays/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "204": { content: never }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    trace?: never
  }
  "/api/playground/map": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/playground/retrieve/{id}": {
    get: {
    parameters: {
      query?: { "session_token"?: string; "language"?: string; "include"?: string; "format"?: string; "fields"?: string }
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> } } }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "410": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/playground/reverse": {
    get: {
    parameters: {
      query?: { "lat"?: number; "lng"?: number; "radius"?: string; "language"?: string; "types"?: string; "categories"?: string; "limit"?: string; "include"?: string; "format"?: string; "fields"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> } } }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/playground/search": {
    get: {
    parameters: {
      query?: { "q"?: string; "proximity"?: string; "lat"?: string; "lng"?: string; "bbox"?: string; "countries"?: string; "language"?: string; "types"?: string; "categories"?: string; "limit"?: string; "include"?: string; "debug"?: string; "format"?: string; "fields"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> } } }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/playground/suggest": {
    get: {
    parameters: {
      query?: { "q"?: string; "proximity"?: string; "lat"?: string; "lng"?: string; "bbox"?: string; "countries"?: string; "language"?: string; "types"?: string; "categories"?: string; "limit"?: string; "session_token"?: string; "debug"?: string; "format"?: string; "fields"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> } } }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/playground/verify": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/projects/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "name": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/projects/{project}": {
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "project": string }
      cookie?: never
    }
    requestBody?: { content: { "application/json": { "name"?: string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/projects/{project}/archive": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "project": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/projects/{project}/keys": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "project": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "project": string }
      cookie?: never
    }
    requestBody: { content: { "application/json": { "name": string; "kind": "publishable" | "secret" } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/projects/{project}/keys/{key}": {
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "project": string; "key": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/projects/{project}/keys/{key}/revoke": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "project": string; "key": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/projects/{project}/keys/{key}/rotate": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "project": string; "key": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/projects/{project}/restore": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "project": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/queries/dashboard": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/queries/frequent": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/queries/prune": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/queries/recent": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/queries/slow": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/queries/stats": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/queries/timeline": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/queries/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/serverless": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/settings/mail": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/sso/check": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/sso/connections": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/sso/connections/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/sso/{id}/acs": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/sso/{id}/metadata.xml": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/sso/{id}/oidc/callback": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/sso/{id}/verify-domain": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/status": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/styles/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/styles/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/styles/{id}/publish": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/styles/{id}/restore": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/support/identity": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/team": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/team-invitation-links/{token}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "token": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/team-invitations": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "data": Array<{ "id": number; "uuid": string; "team_id": number; "email": string; "role": "admin" | "billing" | "member" | "viewer"; "invited_by_user_id"?: number; "accepted_by_user_id"?: number; "status": "pending" | "accepted" | "revoked" | "expired"; "delivery_status": "pending" | "sent" | "failed"; "expires_at": string; "delivered_at"?: string; "accepted_at"?: string; "created_at"?: string; "updated_at"?: string }> } } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/team-invitations/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "data": { "id": number; "uuid": string; "team_id": number; "email": string; "role": "admin" | "billing" | "member" | "viewer"; "invited_by_user_id"?: number; "accepted_by_user_id"?: number; "status": "pending" | "accepted" | "revoked" | "expired"; "delivery_status": "pending" | "sent" | "failed"; "expires_at": string; "delivered_at"?: string; "accepted_at"?: string; "created_at"?: string; "updated_at"?: string } } } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/team-invitations/{token}/accept": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "token": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/team-members": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "data": Array<{ "id": number; "uuid": string; "team_id": number; "user_id": number; "role": "owner" | "admin" | "billing" | "member" | "viewer"; "status": "active" | "suspended"; "created_at"?: string; "updated_at"?: string }> } } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/team-members/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "data": { "id": number; "uuid": string; "team_id": number; "user_id": number; "role": "owner" | "admin" | "billing" | "member" | "viewer"; "status": "active" | "suspended"; "created_at"?: string; "updated_at"?: string } } } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/team/export": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/team/security": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/team/settings": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/teams": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "data": Array<{ "id": number; "uuid": string; "name"?: string; "description"?: string; "member_count"?: number; "status"?: string; "terms_version"?: string; "terms_accepted_at"?: string; "suspended_at"?: string; "suspension_reason"?: string; "usage_warnings"?: boolean; "require_two_factor"?: boolean; "default_project_id"?: number; "parent_team_id"?: number; "spend_cap_cents"?: number; "cap_behavior"?: string; "spend_alert_thresholds"?: string; "subaccount_quota"?: number; "subaccount_rate_per_second"?: number; "first_request_at"?: string; "created_at"?: string; "updated_at"?: string }> } } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "201": { content: { "application/json": { "data": { "id": number; "uuid": string; "name"?: string; "description"?: string; "member_count"?: number; "status"?: string; "terms_version"?: string; "terms_accepted_at"?: string; "suspended_at"?: string; "suspension_reason"?: string; "usage_warnings"?: boolean; "require_two_factor"?: boolean; "default_project_id"?: number; "parent_team_id"?: number; "spend_cap_cents"?: number; "cap_behavior"?: string; "spend_alert_thresholds"?: string; "subaccount_quota"?: number; "subaccount_rate_per_second"?: number; "first_request_at"?: string; "created_at"?: string; "updated_at"?: string } } } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/teams/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "data": { "id": number; "uuid": string; "name"?: string; "description"?: string; "member_count"?: number; "status"?: string; "terms_version"?: string; "terms_accepted_at"?: string; "suspended_at"?: string; "suspension_reason"?: string; "usage_warnings"?: boolean; "require_two_factor"?: boolean; "default_project_id"?: number; "parent_team_id"?: number; "spend_cap_cents"?: number; "cap_behavior"?: string; "spend_alert_thresholds"?: string; "subaccount_quota"?: number; "subaccount_rate_per_second"?: number; "first_request_at"?: string; "created_at"?: string; "updated_at"?: string } } } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "data": { "id": number; "uuid": string; "name"?: string; "description"?: string; "member_count"?: number; "status"?: string; "terms_version"?: string; "terms_accepted_at"?: string; "suspended_at"?: string; "suspension_reason"?: string; "usage_warnings"?: boolean; "require_two_factor"?: boolean; "default_project_id"?: number; "parent_team_id"?: number; "spend_cap_cents"?: number; "cap_behavior"?: string; "spend_alert_thresholds"?: string; "subaccount_quota"?: number; "subaccount_rate_per_second"?: number; "first_request_at"?: string; "created_at"?: string; "updated_at"?: string } } } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "data": { "id": number; "uuid": string; "name"?: string; "description"?: string; "member_count"?: number; "status"?: string; "terms_version"?: string; "terms_accepted_at"?: string; "suspended_at"?: string; "suspension_reason"?: string; "usage_warnings"?: boolean; "require_two_factor"?: boolean; "default_project_id"?: number; "parent_team_id"?: number; "spend_cap_cents"?: number; "cap_behavior"?: string; "spend_alert_thresholds"?: string; "subaccount_quota"?: number; "subaccount_rate_per_second"?: number; "first_request_at"?: string; "created_at"?: string; "updated_at"?: string } } } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/teams/{id}/invitations": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/teams/{id}/invitations/{invitationId}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "invitationId": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/teams/{id}/invitations/{invitationId}/resend": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "invitationId": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/teams/{id}/leave": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/teams/{id}/members/{memberId}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "memberId": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "memberId": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/teams/{id}/people": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/teams/{id}/switch": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/teams/{id}/transfer-ownership": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/themes/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/themes/{slug}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/themes/{slug}/vote": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "slug": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/updates/files/{channel}/{target}/{version}/{file}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "channel": string; "target": string; "version": string; "file": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/updates/{platform}/{arch}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "platform": string; "arch": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/usage": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/usage/keys": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/usage/requests": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/users": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "data": Array<{ "id": number; "uuid": string; "name"?: string; "email"?: string; "avatar"?: string; "email_undeliverable_at"?: string; "email_undeliverable_reason"?: "bounce" | "complaint" | "manual"; "created_at"?: string; "updated_at"?: string }> } } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "201": { content: { "application/json": { "data": { "id": number; "uuid": string; "name"?: string; "email"?: string; "avatar"?: string; "email_undeliverable_at"?: string; "email_undeliverable_reason"?: "bounce" | "complaint" | "manual"; "created_at"?: string; "updated_at"?: string } } } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/users/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "data": { "id": number; "uuid": string; "name"?: string; "email"?: string; "avatar"?: string; "email_undeliverable_at"?: string; "email_undeliverable_reason"?: "bounce" | "complaint" | "manual"; "created_at"?: string; "updated_at"?: string } } } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/v1/usage": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/webhooks/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/webhooks/events": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/webhooks/statushq": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/webhooks/{endpoint}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "endpoint": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "endpoint": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/api/webhooks/{endpoint}/deliveries": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "endpoint": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/webhooks/{endpoint}/deliveries/{delivery}/redeliver": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "endpoint": string; "delivery": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/webhooks/{endpoint}/rotate-secret": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "endpoint": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/api/webhooks/{endpoint}/test": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "endpoint": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/abilities": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/magic-link": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "email": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/magic-link/consume": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "token": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/oauth/clients": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/oauth/clients/{id}": {
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/auth/oauth/clients/{id}/disable": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/oauth/clients/{id}/rotate-secret": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/oauth/connections": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/oauth/connections/{id}/disconnect": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/passkeys": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/passkeys/authentication": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/passkeys/authentication/options": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/passkeys/confirmation/options": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/passkeys/registration": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/passkeys/registration/options": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/passkeys/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/auth/refresh": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/token": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/tokens": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/auth/tokens/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/compat/google/maps/api/geocode/json": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/compat/google/maps/api/place/autocomplete/json": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/compat/google/maps/api/place/details/json": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/compat/mapbox/directions/v5/mapbox/{profile}/{coordinates}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "profile": string; "coordinates": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/compat/mapbox/search/searchbox/v1/forward": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/compat/mapbox/search/searchbox/v1/retrieve/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/compat/mapbox/search/searchbox/v1/reverse": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/compat/mapbox/search/searchbox/v1/suggest": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/confirm-password": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "password": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/dashboard/activity": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/dashboard/buddy": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/dashboard/health": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/dashboard/home": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/dashboard/services": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/dashboard/settings": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/dashboard/stats": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/deployments/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/deployments/avg-time": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/deployments/count": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/deployments/preview": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/deployments/recent": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/deployments/script": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/deployments/terminal": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/disable-two-factor": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "password": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/email/change/{token}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "token": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/email/verification-notification": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/enable-two-factor": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "code": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/generate-authentication-options": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/generate-registration-options": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/generate-two-factor-secret": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/infrastructure/cloud": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/infrastructure/dns": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/infrastructure/environment": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/infrastructure/insights": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/infrastructure/logs": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/infrastructure/mailboxes": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/infrastructure/permissions": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/infrastructure/servers": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/integrations/shopify/install": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/integrations/shopify/uninstall": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/jobs/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/jobs/stats": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/jobs/{id}/retry": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/library/components": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/library/components/downloads": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/library/dependencies": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/library/downloads": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/library/functions": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/library/functions/downloads": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/library/packages": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/library/releases": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/library/releases/avg-time": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/library/releases/count": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/locale/{locale}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "locale": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/login": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "email": string; "password": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/logout": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/logout-all": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/me": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/me/data-export": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/me/email": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/me/password": {
    get?: never
    put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "current_password": string; "password": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/me/sessions": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/me/sessions/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/me/social-accounts": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/me/social-accounts/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/me/teams": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/models/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/models/subscriber-count": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/models/user-count": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/oauth/authorize": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/oauth/introspect": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/oauth/revoke": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/oauth/token": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/password/forgot": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "email": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/password/reset": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "email": string; "token": string; "password": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/password/verify-token": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/cancel-subscription/{id}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/checkout/{id}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/create-invoice-subscription/{id}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/create-payment-intent/{id}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/create-setup-intent/{id}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/create-subscription/{id}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/default-payment-method/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/delete-payment-method/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/fetch-active-subscription/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/fetch-customer/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/fetch-product/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/fetch-transaction-history/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/fetch-user-subscriptions/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/payment-method/{id}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/payment-methods/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/set-default-payment-method/{id}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/store-transaction/{id}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/update-customer/{id}": {
    get?: never
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    trace?: never
  }
  "/payments/update-default-payment-method/{id}": {
    get?: never
    put: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/update-subscription/{id}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/payments/user-default-payment-method/{id}": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/batches": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/batches/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/batches/{id}/cancel": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/dlq": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/dlq/{id}/retry": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/failed": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/failed/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/metrics": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/pause": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/quarantine": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/quarantine/{jobName}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "jobName": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/resume": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/retry-failed": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/stats": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queue/workers": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/queues/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/realtime/stats": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/realtime/websockets": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/referrals": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/referrals/code": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/register": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "email": string; "password": string; "name": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/releases/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/releases/stats": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "403": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/robots.txt": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/sitemap.xml": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/two-factor": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/two-factor/recovery-codes": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "code": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "304": { content: never }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/accounts": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/accounts/usage": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/accounts/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    trace?: never
  }
  "/v1/accounts/{id}/keys": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/accounts/{id}/keys/{keyId}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "keyId": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/accounts/{id}/suspend": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/accounts/{id}/unsuspend": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/attribution": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "304": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/autocomplete.js": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "304": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/autocomplete/{version}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "version": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "304": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/batch": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "202": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/batch/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "204": { content: never }
      "401": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/batch/{id}/results": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/boundaries": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/boundaries/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/boundaries/{id}/geojson": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/categories": {
    get: {
    parameters: {
      query?: { "language"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/datasets": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/datasets/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    trace?: never
  }
  "/v1/datasets/{id}/export": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/datasets/{id}/features": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/datasets/{id}/features/{featureId}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "featureId": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "featureId": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "featureId": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/datasets/{id}/import": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/directions": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/elevation": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/exports": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/exports/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/exports/{id}/download": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/extracts": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "201": { content: never }
      "202": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/extracts/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/extracts/{id}/download": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/feedback": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/fonts/{fontstack}/{range}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "fontstack": string; "range": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/geocode/bulk": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/geofences": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/geofences/evaluate": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/geofences/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    trace?: never
  }
  "/v1/geofences/{id}/states": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/ip": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/ip/{address}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "address": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/isochrone": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/match": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/matrix": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/mcp": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "202": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/openapi.json": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "304": { content: never }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/optimize": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/overlays/": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/overlays/import": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/overlays/{id}": {
    get?: never
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "204": { content: never }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    options?: never
    head?: never
    patch: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    trace?: never
  }
  "/v1/postcodes/{country}/{code}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "country": string; "code": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/retrieve/{id}": {
    get: {
    parameters: {
      query?: { "session_token"?: string; "language"?: string; "include"?: string; "format"?: string; "fields"?: string }
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> } } }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "410": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/reverse": {
    get: {
    parameters: {
      query?: { "lat"?: number; "lng"?: number; "radius"?: string; "language"?: string; "types"?: string; "categories"?: string; "limit"?: string; "include"?: string; "format"?: string; "fields"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> } } }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/search": {
    get: {
    parameters: {
      query?: { "q"?: string; "proximity"?: string; "lat"?: string; "lng"?: string; "bbox"?: string; "countries"?: string; "language"?: string; "types"?: string; "categories"?: string; "limit"?: string; "include"?: string; "debug"?: string; "format"?: string; "fields"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> } } }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/sprites/{version}/{file}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "version": string; "file": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/static/{style}/{position}/{size}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "style": string; "position": string; "size": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/styles": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/styles/{owner}/{spec}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "owner": string; "spec": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "304": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/styles/{spec}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "spec": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "304": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/suggest": {
    get: {
    parameters: {
      query?: { "q"?: string; "proximity"?: string; "lat"?: string; "lng"?: string; "bbox"?: string; "countries"?: string; "language"?: string; "types"?: string; "categories"?: string; "limit"?: string; "session_token"?: string; "debug"?: string; "format"?: string; "fields"?: string }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": { "results": Array<{ "id"?: string; "text": string; "center": { "lat": number; "lng": number }; "bbox"?: Array<number>; "placeType"?: "address" | "place" | "postcode" | "region" | "district" | "country" | "poi"; "relevance"?: number; "properties"?: { "id"?: string; "name"?: string | null; "type"?: string; "house_number"?: string | null; "housenumber"?: string | null; "street"?: string | null; "road"?: string | null; "unit"?: string | null; "postcode"?: string | null; "city"?: string | null; "district"?: string; "state"?: string | null; "country_code"?: string | null; "confidence"?: "rooftop" | "interpolated" | "street"; "accuracy"?: string; "source"?: string; "category"?: string; "categories"?: Array<string>; "suggestion_kind"?: string; "input_kind"?: string; "plus_code"?: string | null; "near"?: string; "near_meters"?: number; "permanent"?: boolean; "timezone"?: string | null; "boundaries"?: Array<Record<string, unknown>> | null; [key: string]: unknown } }>; "attribution": string; "storage"?: "temporary" | "permanent"; "debug"?: Record<string, unknown> } } }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/terrain.json": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "304": { content: never }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/tilequery/{coordinates}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "coordinates": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/tiles.json": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "304": { content: never }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/tilesets": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/tilesets/{id}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "201": { content: never }
      "204": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/tilesets/{id}/tiles.json": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "204": { content: never }
      "401": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/tilesets/{id}/v{version}/{z}/{x}/{y}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "version": string; "z": string; "x": string; "y": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "204": { content: never }
      "401": { content: never }
      "404": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "409": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/timezone": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/tokens": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "201": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/usage": {
    get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "422": { content: never }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/verify": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: never }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/v1/verify/bulk": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: never }
      "400": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "401": { content: never }
      "403": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "422": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "429": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "500": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
      "503": { content: { "application/problem+json": { "type": string; "title": string; "status": number; "code": "invalid_parameter" | "missing_key" | "invalid_key" | "origin_not_allowed" | "scope_not_allowed" | "secret_key_in_url" | "secret_key_in_browser" | "ip_not_allowed" | "key_suspended" | "team_suspended" | "plan_not_entitled" | "region_mismatch" | "not_found" | "method_not_allowed" | "conflict" | "gone" | "payload_too_large" | "unprocessable" | "reserved_address" | "rate_limited" | "quota_exceeded" | "spend_cap_reached" | "internal_error" | "unavailable"; "detail"?: string; "request_id"?: string; "param"?: string; "signup_url"?: string; "upgrade_url"?: string; "reset_at"?: string; "status_url"?: string } } }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/verify-authentication": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/verify-email/{id}/{token}": {
    get: {
    parameters: {
      query?: never
      header?: never
      path: { "id": string; "token": string }
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/verify-registration": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "401": { content: never }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/verify-two-factor-login": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: { content: { "application/json": { "challenge_token": string; "code": string } } }
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/webhooks/email/commshq": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/webhooks/email/mailgun": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/webhooks/email/postmark": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/webhooks/email/postshiba": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/webhooks/email/sendgrid": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/webhooks/email/ses": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  "/webhooks/payments": {
    get?: never
    put?: never
    post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      "200": { content: { "application/json": Record<string, unknown> } }
      "422": { content: never }
      "500": { content: never }
    }
  }
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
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
