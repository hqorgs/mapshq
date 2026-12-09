# Errors

Every `/v1` error is `application/problem+json` (ADR 0004). The `code` is stable; `detail` is
for people and may change.

```json
{ "type": "https://mapshq.org/errors/invalid_parameter", "title": "Invalid parameter", "status": 400,
  "code": "invalid_parameter", "detail": "limit must be an integer from 1 to 10", "param": "limit",
  "request_id": "req_..." }
```

| Status | Code | When |
|---|---|---|
| 400 | `invalid_parameter` | A parameter is malformed or out of range; `param` names it |
| 401 | `missing_key` | No `X-MapsHQ-Key` |
| 401 | `invalid_key` | Unknown, revoked or expired key |
| 403 | `origin_not_allowed` | A publishable key used from an origin it is not restricted to |
| 403 | `scope_not_allowed` | The key's scopes do not include this endpoint |
| 403 | `secret_key_in_url` | A secret key sent as a query parameter |
| 403 | `secret_key_in_browser` | A secret key sent by a browser (the request has an `Origin` or `Sec-Fetch-Mode` header). Rotate it, and use a publishable key with an origin allowlist in the browser |
| 403 | `ip_not_allowed` | A secret key used from an address outside its allowed IP ranges |
| 403 | `key_suspended` | The key is suspended (an abuse hold); it works again once reinstated |
| 403 | `team_suspended` | The account is suspended; `detail` says why. Every key of the account is refused |
| 403 | `plan_not_entitled` | The team's plan does not include the feature asked for: `permanent=true` (permanent geocoding, #144) or `GET /v1/ip` (IP geolocation, #157), both on Pro and Business; `upgrade_url` says where to upgrade. Refused before metering, so it costs nothing |
| 404 | `not_found` | Unknown id, or a removed feature's id after its grace period (`config.mapshq.ids.tombstoneDays`, 365 days); an IP address no dataset has anything for |
| 410 | `gone` | A removed feature's id within its grace period, or an address whose street merged into one without its number (#58) |
| 422 | `unprocessable` | Verify or batch input that parses but cannot be used; `GET /v1/ip` when the caller's address cannot be determined |
| 422 | `reserved_address` | `GET /v1/ip`: the address is not on the public internet (private, loopback, documentation, multicast…); `detail` names the block. Not metered |
| 429 | `rate_limited` | Too many requests; `Retry-After` says when to retry. On keyless `GET /v1/suggest`, also includes `signup_url`, `upgrade_url` and `reset_at` |
| 429 | `quota_exceeded` | Free-plan hard cap; `upgrade_url` says where to upgrade, `reset_at` when the allowance renews, and `Retry-After` counts down to it |
| 500 | `internal_error` | An unexpected failure; the body carries no detail, quote `request_id` to support |
| 503 | `unavailable` | No index release is loaded (or, for `GET /v1/ip`, no IP database is installed); `Retry-After` is set |

A 5xx body also carries `status_url`, the public status page (`https://status.mapshq.org`), where
outages and incidents are reported (#106).

## Headers

- `X-Request-Id` is on every response. A client may send its own (8 to 200 characters of
  letters, digits, `_`, `.`, `:` or `-`); it is echoed and attached to log lines and error reports.
- `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`, and `Retry-After` on 429.
- `X-HQ-Usage` on successful responses.

Implementation: `app/Support/ApiError.ts` (catalogue, mapping, renderer).
