# Suggest and retrieve

Typeahead: suggestions while someone types an address, then the full result for the one they pick.
The [quickstart](../quickstart.md) shows both in use.

## `GET /v1/suggest`

`GET /v1/suggest?q=<partial address>&session_token=<uuid>[&limit=][&lat=&lng=][&proximity=ip][&countries=][&bbox=][&language=][&types=]`

- `q`: what has been typed so far, up to 200 characters. The last word matches as a prefix, and
  from five characters on one typo is forgiven. An empty or one-letter `q` answers
  `{ "results": [] }` rather than an error, so it is safe to call on every keystroke.
- `session_token`: a UUID your code generates for each address being typed. It groups the
  suggestions and the retrieve into [one session](../concepts/sessions.md). Without it, each call is
  billed as a request.
- The [location bias](../concepts/bias.md) parameters narrow and order the results.

The answer is `{ results, attribution }`, best first. Each result is a ts-maps `GeocodingResult`:
`id`, `text`, `center`, `placeType`, `relevance` and `properties`. A typed house number that was
found makes an `address` result with `properties.confidence` (see
[result confidence](../concepts/confidence.md)).

Response headers:

| Header | |
|---|---|
| `X-MapsHQ-Billable` | `session` (this call started a billable session), `none` (part of one already counted, or a free keyless public request) or `request` (no `session_token`) |
| `X-MapsHQ-Access` | `public` when served under the free unauthenticated hourly allowance; absent on keyed requests |
| `X-MapsHQ-Session` | `new` when a token with history started a new session (past 50 suggests, or idle for 120 seconds) |
| `X-MapsHQ-Degraded` | `1` when house numbers couldn't be looked up in time and results are at street level |
| `X-MapsHQ-Release` | The data release that answered |
| `Server-Timing` | How long each stage took |
| `X-MapsHQ-Cache` | `edge` when Cloudflare's edge answered a repeat, `miss` when it looked and forwarded; absent when it didn't look |

An answer from the edge (`X-MapsHQ-Cache: edge`) has no `X-MapsHQ-Billable`, `X-MapsHQ-Session`,
`X-HQ-Usage` or `Server-Timing`: it's billed a moment later, exactly as a miss would be, when the
edge passes the request on. See [repeated queries](search.md#repeated-queries).

## Free unauthenticated access

You can call `GET /v1/suggest` without an API key to try address typeahead right away. Unauthenticated
callers get **60 requests per hour per IP address** (`config.mapshq.suggest.public.perHour`), tracked
in the standard `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset` headers.

- Responses carry `X-MapsHQ-Access: public` and `X-MapsHQ-Billable: none`.
- Paid-only features (`types=poi`, `categories=`, `debug=1`, private overlays) are not available without a key.
- Once the hourly allowance is spent, `/v1/suggest` answers `429 rate_limited` with `Retry-After`,
  `reset_at`, `signup_url` (`https://mapshq.org/register`), and `upgrade_url` (`https://mapshq.org/pricing`).
- If you pass an API key, it is always verified strictly (an invalid or revoked key still returns `401 invalid_key`).

## `GET /v1/retrieve/{id}`

`GET /v1/retrieve/<result id>?session_token=<uuid>`

The full result for a suggestion, by its `id`, as `{ results: [result], attribution }`. With the
suggestions' `session_token`, it ends the session and costs nothing more. Without one, it is billed
as a request.

`include=timezone` adds `properties.timezone`, and `include=boundaries` adds
`properties.boundaries` (the administrative areas at the result).

Ids stay valid across data refreshes. The id of an address that has since been removed answers
`410 gone` for a year, then `404 not_found`.

## Errors

Both endpoints answer errors as `application/problem+json` with a stable `code`; see
[errors](./errors.md). The common ones while integrating are `missing_key`, `invalid_key` and
`origin_not_allowed` (a publishable key used from a page whose origin it doesn't list).
