# Rate limits and quotas

Every plan has a monthly allowance of [sessions and requests](./concepts/sessions.md), and a rate
limit per key. The numbers below come from the plans MapsHQ bills by (`config/saas.ts`); a test fails
if this page and the plans disagree.

## Monthly allowances and rate limits

| | Free | Pro | Business |
|---|---|---|---|
| Typeahead sessions a month | 10,000 | 100,000 | 1,000,000 |
| Requests a month | 10,000 | 100,000 | 1,000,000 |
| Permanent geocodes a month | 0 | 10,000 | 100,000 |
| Requests per second, per key | 10 | 50 | 200 |
| Team members | 1 | 5 | 20 |
| Past the monthly allowance | Refused until the month renews | Billed as overage | Billed as overage |

Prices and overage rates are on the [pricing page](https://mapshq.org/pricing). Overage applies on
monthly plans; a yearly plan stops at its monthly allowance, like Free.

## When a limit is reached

- **Too fast:** `429 rate_limited`, with `Retry-After` in seconds. Back off and retry. In ts-maps
  this is a `MapsHQRateLimitError` with `retryAfter`, and a `GeocoderChain` uses its next provider
  until then.
- **Keyless `/v1/suggest` hourly limit (60 requests/hour per IP):** `429 rate_limited`, with
  `signup_url`, `upgrade_url`, `reset_at` and `Retry-After`. Sign up for a free API key to get
  10,000 sessions/month.
- **Allowance used up on Free:** `429 quota_exceeded`, with `upgrade_url`, `reset_at` and a
  `Retry-After` that counts down to the renewal.

Every metered answer carries `X-HQ-Usage`: the meter, how much of the month's allowance is used, the
limit and its state (`over` once past it). `GET /v1/usage`, with a key that has the `usage:read`
scope, returns the details. Owners and billing
members get an email at 80% and at 100% of an allowance.

## Per-request limits

| | |
|---|---|
| `q` | Up to 200 characters |
| `limit` | 1 to 10 results (default 5) |
| `countries` | Up to 10 |
| Suggestions in one session | 50 |
| Session idle timeout | 120 seconds |
| Request body, `POST /v1/verify` | 16 KB |
| Request body, `POST /v1/geocode/bulk` and `POST /v1/verify/bulk` | 256 KB |
| Request body, `POST /v1/batch` | 16 MB |
