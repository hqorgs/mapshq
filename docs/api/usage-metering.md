# Usage metering

How MapsHQ counts what it bills (#75). Plans and prices are ADR 0005.

## What counts

| Endpoint | Counts | Billing meter |
|---|---|---|
| `GET /v1/suggest` with a `session_token` | one `suggest_sessions` for the call that starts a session, nothing for the rest of it | `sessions` |
| `GET /v1/suggest` without a token | one `geocode_requests` | `requests` |
| `GET /v1/retrieve/{id}` | nothing inside a session; one `geocode_requests` without a token | `requests` |
| `GET /v1/search` | one `geocode_requests` | `requests` |
| `GET /v1/search`, `GET /v1/retrieve/{id}`, `POST /v1/verify`, `POST /v1/batch` with `permanent=true` (#144; Pro and Business) | one `geocode_permanent` per request (per row for a batch), instead of the endpoint's usual meter | `geocode_permanent` |
| `GET /v1/reverse` | one `reverse_requests` | `requests` |
| `GET /v1/attribution` | nothing | |
| `POST /v1/verify` (#141) | one `verify_requests` | `requests` |
| `POST /v1/batch` (#142) | one `batch_rows` per row | `requests` |
| `GET /v1/postcodes/{country}/{code}` (#156) | one `postcode_requests` | `requests` |
| `GET /v1/timezone` (#154) | one `timezone_requests` | `requests` |
| `GET /v1/boundaries` (#155) | one `boundary_requests` | `requests` |
| `GET /v1/tilequery/{lng},{lat}` (#168) | one `tilequery_requests` | `requests` |
| `GET /v1/static/{style}/{position}/{size}` (#165) | one `static_maps` | `requests` |
| `GET` and `POST /v1/directions` (#173) | one `directions` | `requests` |
| `POST /v1/matrix` (#174) | one `matrix_elements` per origin and destination pair | `requests` |
| `GET /v1/isochrone` (#175) | one `isochrone_contours` per contour | `requests` |
| `POST /v1/match` (#176) | one `match` | `requests` |
| `POST /v1/optimize` (#177) | one `optimize_stops` per stop | `requests` |
| `GET` and `POST /v1/elevation` (#178) | one `elevation` | `requests` |
| `GET /v1/ip`, `GET /v1/ip/{address}` (#157; Pro and Business) | one `ip_requests` | `requests` |

Only successful answers count: anything but a 2xx (a refusal, an error, a redirect) is never billed. Keys with the `internal` scope
(`buddy maps:internal-key`, for probes and load tests) are never counted. A team that is one of MapsHQ's own apps (the `internal-account`
feature flag, set by staff at `/admin/flags`) is counted as usual, but its plan never caps it and it is never invoiced for overage.

## Where it is stored

- `usage_counters`: per team, billing meter and UTC month. Quotas (#80), overage (#79) and
  `GET /v1/usage` (#83) read it.
- `usage_daily`: per API key, endpoint meter, UTC day and `source`, with the key's project and team,
  for the dashboard's breakdown. A team's daily rows sum to its monthly counters.
- `request_stats`: every answer a key's request got, billed or not, per key, endpoint meter, UTC
  day, status, caller country (`CF-IPCountry`, `XX` when unknown) and `source`: a count, the total
  time to answer, and a histogram of that time in buckets up to 10, 25, 50, 100, 250, 500 and
  1000 ms, plus one for slower answers. It feeds the dashboard's error rate, median latency and
  status and country breakdowns (#121) and is never what anyone is billed for. Counted in memory and
  written on the same flush interval as the counters, with an upsert that adds on the database's
  side; a failed write is logged and dropped.

## The playground

Requests from the dashboard playground (#124, `/api/playground/*`, `app/Middleware/PlaygroundKey.ts`)
run as a key of the team the member chose and are billed exactly like `/v1`: same meters, same
allowance, same quota refusals. Their `usage_daily` rows carry `source = 'playground'` (`api` for
everything else), so the dashboard can show what trying queries cost. Each member spends their own
request budget there (`playground.perSecond`, 10), never the key's, and no enumeration watch runs on
it, so trying queries cannot slow or flag an integration.

Counting happens in memory on the request path; the counters are written every
`metering.flushSeconds` (config/mapshq.ts, 10 seconds, `MAPS_METERING_FLUSH_SECONDS`) with one additive upsert per row, so any
number of API processes converge on the same totals. A graceful stop writes what is buffered. A
hard crash loses at most one flush interval.

Implementation: `app/Billing/meter.ts`, `app/Middleware/MeterUsage.ts`, `routes/v1.ts`
(`meter:` on each route). Exactness is tested in `tests/feature/billing/metering-replay.test.ts`.

## Quotas

Each billable request is admitted against its team's monthly allowance of the billing meter it is
expected to cost, before the action runs (#80, `app/Billing/policy.ts`):

- **Free** (no overage) is a hard cap. The request that would pass the allowance, plus
  `quota.freeGracePercent` (0, ADR 0005), is refused with `429 quota_exceeded`: the body carries
  `upgrade_url` and `reset_at` (the first instant of next UTC month), `Retry-After` counts down to
  it, and `X-HQ-Usage` reports the meter `over`. A refused request is not billed.
- **Pro and Business** are never refused. Past the allowance the request is served,
  `X-HQ-Usage` reports `over`, and the overage is billed (#79).
- A team whose renewal is `past_due` keeps its paid plan while Stripe retries the charge
  (`pastDueEntitles` in config/saas.ts) and drops to Free when Stripe gives up.
- An upgrade takes effect on the next request: subscription changes clear the team's cached
  entitlements.

Every billable answer carries `X-HQ-Usage: <meter>;<used>;<limit>;<state>[;upgrade=<url>]`.

Sessions and requests are separate meters: a team out of requests can still start typeahead
sessions, and the other way round. The meter is predicted from the request: suggest and retrieve
with a `session_token` cost a session, or nothing when the session is already counted, and a call
that costs nothing is never refused. So a session started under the cap runs to its end.

Admission is shared by every API process through the cache's Redis. A process leases units ten at
a time and the leases are cut at the cap, so the processes together never admit more than the
allowance. A unit a process leased and has not spent stays unavailable to the others until its
next flush, so near the cap a request can be refused up to one flush interval early; it is never
admitted late. A unit admitted for a request that then fails, or turns out to cost nothing, is
given back.

Tested in `tests/feature/billing/quota.test.ts` and, across two processes,
`tests/feature/search/limits-two-processes.test.ts`.

## Reading usage

`GET /v1/usage` (#83) answers the key's team for this month with a secret key holding the
`usage:read` scope (publishable keys cannot hold it). Per billing meter: `used`, `limit` (`null` when
unlimited), `period`, `state`, `upgradeUrl` (the HQ usage shape), plus `overage` (units past the
allowance on a paid plan), `projected` (this month's pace carried to its end) and
`projectedOverage`. `daily=1` adds one row per day and endpoint meter, `{ day, meter, count, playground }`, where
`playground` is the part of `count` spent in the dashboard playground; `project_id` and `key_id`
narrow it to one project or key of the team. `period=previous` reports last month instead, projected at
what it used (it is over). With `daily=1`, `from` and `to` (UTC days, inclusive, at most 92 apart) give
the daily series its own days, echoed as `range`; `meters` and `period` stay this month's. The numbers come from `app/Billing/usage.ts`, the same
function the dashboard (#121) and the HQ usage route (#109) read, and include units not yet
written. A report is reused for `usage.cacheSeconds` (5).

Every report also carries `tiles`, the team's traffic on tiles.mapshq.org this period (#160):
`requests` (served tiles), `tilejson`, `bytes` and `collectedUntil`, how far collection has reached.
With `daily=1` it adds `tiles.daily`, `{ day, requests, tilejson, bytes }`, narrowed by `project_id`
and `key_id` like the endpoint series. Tiles are counted, not billed or limited; the HQ usage route
reports them as a `tiles` meter with no limit. How they are counted is in [Tiles](./tiles.md#usage).

The dashboard reads the answers behind the bill from `GET /api/usage/requests` (signed in, the
`usage.view` permission, 60 a minute). `from` and `to` are UTC days, inclusive, at most 92 days
apart, and default to this month so far; `project_id`, `key_id` and `endpoint` narrow it. It
answers `total`, `errors` (status 400 or more, refusals included), `serverErrors` (500 or more),
`errorRate`, `medianMs` (interpolated from the buckets; `medianOver` is true when the median is past
the last one), `byStatus`, `byCountry` (`{ country, count, errors }`, most first) and `daily`
(`{ day, count, errors }`). A bad parameter is a 422 naming it. The overview takes `?key=<id>` to
narrow its chart and these numbers to one key; the API keys page links each key's 14-day total there.

`GET /api/usage/keys` (same access and limit) lists every key of the team, revoked ones included, with
the units it spent over the same kind of range: `{ key_id, name, kind, revoked, project_id, project,
sessions, requests, total }`, most first, narrowed by `project_id` or `endpoint`. It names keys, never
any part of one, so every role that may see usage may read it. The usage page's "by key" table and its
project and key filters read it; its "Last period" preset is `period=previous`.
The country is a label from Cloudflare's header and is not used for anything else.

## Usage notices

Every five minutes `SendUsageNoticesJob` (#81) emails a team's owner and `billing` members when a
meter reaches `quota.noticeThresholds` percent of its allowance (80 and 100). Each threshold is sent
once per team, meter and month (`usage_notices`, unique). When several thresholds were crossed
between two scans only the highest is mailed. Free teams are told what happens at the cap and where
to upgrade; paid teams the overage rate and this month's projected cost. A team can turn off the
early warning (`usageWarnings` on the team), never the 100% notice. Each notice also dispatches
`usage:threshold_reached` for customer webhooks (#86). Unlimited meters get no notice.

A mail that reaches nobody is sent again after 5, 10, 20 minutes and so on, each wait twice the one
before, and given up after a day. Phones and webhooks are told at once and only once, whether the mail
arrives or not.

## Overage billing

Every hour `ReportOverageJob` (#79, `app/Billing/overage.ts`) reports a Pro or Business team's units
past its allowance to Stripe as meter events on the plan's overage meter (`mapshq_sessions`,
`mapshq_requests` in config/saas.ts). Stripe prices them with the plan's overage price and adds them
to the next invoice.

Overage is reported by closed UTC day. A day's units per billing meter come from `usage_daily`,
whose rows sum to the monthly counters; the day's overage is the units past the allowance that
accrued that day. A day counts as closed once it ended three flush intervals and a minute ago, so
no process still holds unwritten units for it; today's units are reported tomorrow. Each day is
reported once: the framework's `reportOverageSlice` records it in `payment_usage_reports`, and the
meter event's identifier is the day, so a re-run, a crash half way or two runs at once bill nothing
twice. A refused report fails the job and is retried on the next run.

The allowance is a calendar month (UTC), like the counters. Each unit past it is billed once, on the
Stripe invoice whose period contains the day it was used, with a timestamp at the end of that day.
Stripe accepts meter events up to 35 days old, so days older than 34 days are not reported. The
customer billed is the team's own Stripe customer. A team over its allowance that has no customer
is logged, and its overage is reported once it has one. Free teams are never reported: they are
refused at the allowance instead.

Overage from a subscription that has ended cannot be metered. Stripe accepts a meter event for it
but puts it on no invoice, and a day closes after the subscription ended on it. So the closed days a
recently ended monthly subscription still owes, up to and including the day it ended, are billed
with the framework's `invoiceOverageSlice` instead. That bills them as invoice items at the plan's
overage price. `invoicePendingOverage` then puts the items on an invoice of their own, charged to
the team's payment method, with Stripe Tax when `billing.automaticTax` is on. These days share the
`payment_usage_reports` ledger with the meter events, so each day is billed once, one way or the
other. Every run invoices any items an interrupted run left pending.

Tested in `tests/feature/billing/overage.test.ts`. With a real `sk_test_` key in
`STRIPE_SECRET_KEY`, the same file checks that the overage reaches the customer's meter in Stripe
test mode.
