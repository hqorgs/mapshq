# Errors

Every `/v1` error is `application/problem+json` (ADR 0004). The `code` is stable; `detail` is
for people and may change.

```json
{ "type": "https://mapshq.org/errors/invalid_parameter", "title": "Invalid parameter", "status": 400,
  "code": "invalid_parameter", "detail": "limit must be an integer from 1 to 10", "param": "limit",
  "request_id": "req_..." }
```

`type` is a link to the code's section below.

| Status | Code | Meaning |
|---|---|---|
| 400 | [`invalid_parameter`](#invalid-parameter) | Invalid parameter |
| 401 | [`missing_key`](#missing-key) | API key required |
| 401 | [`invalid_key`](#invalid-key) | Invalid API key |
| 403 | [`origin_not_allowed`](#origin-not-allowed) | Origin not allowed for this key |
| 403 | [`scope_not_allowed`](#scope-not-allowed) | Key scope does not allow this endpoint |
| 403 | [`secret_key_in_url`](#secret-key-in-url) | Secret keys must not be sent in the URL |
| 403 | [`secret_key_in_browser`](#secret-key-in-browser) | Secret keys must not be used from a browser |
| 403 | [`ip_not_allowed`](#ip-not-allowed) | Address not allowed for this key |
| 403 | [`key_suspended`](#key-suspended) | API key suspended |
| 403 | [`team_suspended`](#team-suspended) | Account suspended |
| 403 | [`plan_not_entitled`](#plan-not-entitled) | Plan does not include this feature |
| 403 | [`region_mismatch`](#region-mismatch) | Request sent to wrong regional endpoint |
| 404 | [`not_found`](#not-found) | Not found |
| 405 | [`method_not_allowed`](#method-not-allowed) | Method not allowed |
| 409 | [`conflict`](#conflict) | Conflict |
| 410 | [`gone`](#gone) | Gone |
| 413 | [`payload_too_large`](#payload-too-large) | Payload too large |
| 422 | [`unprocessable`](#unprocessable) | Unprocessable input |
| 422 | [`reserved_address`](#reserved-address) | Address is not on the public internet |
| 429 | [`rate_limited`](#rate-limited) | Too many requests |
| 429 | [`quota_exceeded`](#quota-exceeded) | Quota exceeded |
| 429 | [`spend_cap_reached`](#spend-cap-reached) | Monthly spend cap reached |
| 500 | [`internal_error`](#internal-error) | Internal error |
| 503 | [`unavailable`](#unavailable) | Service unavailable |

A 5xx body also carries `status_url`, the public status page (`https://status.mapshq.org`), where
outages and incidents are reported (#106).

## Headers

- `X-Request-Id` is on every response. A client may send its own (8 to 200 characters of
  letters, digits, `_`, `.`, `:` or `-`); it is echoed and attached to log lines and error reports.
- `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`, and `Retry-After` on 429.
- `X-HQ-Usage` on successful responses.

Implementation: `app/Support/apiErrorCodes.ts` (catalogue), `app/Support/ApiError.ts` (mapping, renderer).

## Causes and fixes

### invalid_parameter

**400.** A parameter is missing, malformed or out of range. `param` names it and `detail` says what
it accepts.

**Fix:** Correct that parameter. Sending the same request again gives the same answer.

### missing_key

**401.** The request has no API key.

**Fix:** Send your key in the `X-MapsHQ-Key` header. Keys are under [Dashboard → API
keys](https://mapshq.org/dashboard/keys).

### invalid_key

**401.** The key is unknown, revoked or past its expiry date.

**Fix:** Check that the whole key was copied, and that the dashboard lists it as active. If it was
revoked or lost, create a new one: a key cannot be shown again.

### origin_not_allowed

**403.** A publishable key was used from a site it does not list.

**Fix:** Add the page's origin to the key, scheme and port included: `https://shop.example.com`, or
`http://localhost:3000` while you develop.

### scope_not_allowed

**403.** The key's scopes do not include this endpoint. `detail` names the missing one.

**Fix:** Add the scope to the key in the dashboard. Scopes marked for servers, such as `verify` and
`usage:read`, need a secret key.

### secret_key_in_url

**403.** A secret key was sent as a query parameter, where logs and browser histories keep it.

**Fix:** Send it in the `X-MapsHQ-Key` header, and rotate the key.

### secret_key_in_browser

**403.** A secret key was sent by a browser (the request has an `Origin` or `Sec-Fetch-Mode`
header).

**Fix:** Rotate the key, since anyone who opened the page could read it. Use a publishable key that
lists your origins in the browser.

### ip_not_allowed

**403.** A secret key was used from an address outside its allowed IP ranges.

**Fix:** Add your server's outgoing address or CIDR range to the key, or empty the list to accept
any address.

### key_suspended

**403.** The key is on hold after unusual use.

**Fix:** [Contact support](https://mapshq.org/support). The same key works again once the hold is
lifted.

### team_suspended

**403.** The account is suspended, so all of its keys are refused. `detail` says why.

**Fix:** Settle what `detail` names, or [contact support](https://mapshq.org/support).

### plan_not_entitled

**403.** The plan does not include what was asked for, such as points of interest, `permanent=true`
or `GET /v1/ip`. Refused before metering, so it costs nothing.

**Fix:** Upgrade at `upgrade_url`, or leave the feature out of the request. The [pricing
page](https://mapshq.org/pricing) lists what each plan includes.

### region_mismatch

**403.** The project belongs to another endpoint: its data stays in the EU, or it has a dedicated
instance. It also happens when a dedicated instance is sent a key of another project.

**Fix:** Send the request to the host `detail` names, or to your dedicated instance.

### not_found

**404.** No endpoint or feature has this address. A removed feature's id answers this once its grace
period is over (365 days), and `GET /v1/ip` when no dataset covers the address.

**Fix:** Check the path and the id. For an id you stored long ago, search for the address again.

### method_not_allowed

**405.** The endpoint exists, but not for this HTTP method.

**Fix:** Use a method from the `Allow` header, where the answer has one, or see the [API
reference](https://mapshq.org/api-reference).

### conflict

**409.** The request clashes with the state of something: an overlay with the same name exists, a
batch, export, extract or tileset is not finished yet, or an `Idempotency-Key` is still in progress
or was used with a different body.

**Fix:** For a job, wait until its status is complete, then fetch it. For a name, choose another.
For an idempotency key, wait and repeat the same request, or use a new key for a new one.

### gone

**410.** The feature was removed from the data within the last 365 days, or its street was merged
into one that has no such number.

**Fix:** Search for the address again and store the new id.

### payload_too_large

**413.** The request body is larger than the endpoint accepts.

**Fix:** Split the data into several requests. The sizes are under [per-request
limits](../limits.md#per-request-limits).

### unprocessable

**422.** The input could be read but not used: a batch row without an address, too many rows, or a
call to `GET /v1/ip` whose caller's address cannot be determined.

**Fix:** `detail` names the row or field at fault. Correct it and send the request again.

### reserved_address

**422.** `GET /v1/ip` was asked about an address that is not on the public internet (private,
loopback, documentation, multicast). `detail` names the block. Not metered.

**Fix:** Send the visitor's public address. Behind a proxy, that is usually in a forwarding header,
not the connection's own address.

### rate_limited

**429.** Too many requests in a short time. Without a key, `GET /v1/suggest` also answers
`signup_url`, `upgrade_url` and `reset_at`.

**Fix:** Wait the seconds in `Retry-After`, then retry. [Rate limits](../limits.md) lists what each
plan allows.

### quota_exceeded

**429.** The month's allowance is used up on a plan that does not bill overage.

**Fix:** Upgrade at `upgrade_url`, or wait until `reset_at`. `Retry-After` counts down to it.

### spend_cap_reached

**429.** Overage this month has reached the spend cap your team set to stop at.

**Fix:** An owner or billing member can raise or remove the cap at `upgrade_url`. Otherwise requests
resume with the next month.

### internal_error

**500.** Something failed on our side. The body carries no detail.

**Fix:** Retry once. If it continues, send `request_id` to [support](https://mapshq.org/support).

### unavailable

**503.** The service cannot answer right now, for example while its data is being loaded.

**Fix:** Retry after the seconds in `Retry-After`. `status_url` leads to the status page.
