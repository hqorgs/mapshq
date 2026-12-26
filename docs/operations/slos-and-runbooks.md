# Health, monitoring and runbooks (#68, #107, #111)

Objectives, how they are measured, the burn-rate alerts and the paging policy are in
[slo.md](slo.md). This page covers the health endpoints and the StatusHQ checks.

| Signal | Objective | Measured by |
|---|---|---|
| Monthly `/v1` availability | 99.5% (plans' SLA targets in `/legal/sla`) | `EvaluateSloJob`, [slo.md](slo.md) |
| `/v1/suggest` server-side p95 / p50 | 60 ms / 20 ms | `EvaluateSloJob`, [slo.md](slo.md) |
| Tile freshness | ≤ 8 days behind the weekly build | `CheckTileFreshnessJob` (#170) |
| Index freshness | Monthly refresh with no golden regressions | the release gate (#40) |

## Health and readiness (#68)

The framework serves two endpoints:

- `GET /api/health/live` says the process answers. It touches no dependency. Restart policies use it, so a box is never restarted for an outage a restart cannot fix.
- `GET /api/health/ready` (and its alias `GET /api/health`) runs every probe and answers 503 when a required one fails. Traffic, the SLO evaluation (#111) and StatusHQ use it.

Readiness checks the database and cache, plus the search probes in `config/health.ts` (`app/Health/probes.ts`). Each probe has an 800 ms deadline and the answer is reused for 2 s (`config/mapshq.ts` → `health`), so the endpoint answers within a second even when a dependency hangs.

| Failing probe | Meaning | What to do |
|---|---|---|
| `search-engine` | Typesense did not answer, answered that it is not ready, or serves no release. After a restart it rebuilds its in-memory index for 5 to 8 minutes and stays here until it finishes. | `./buddy search:status` for the engine's own answer and memory. If it is loading, wait; liveness stays green. If it is down, see [restart](../runbooks/restart.md#3-the-search-engine). |
| `address-store` | No Tier 2 release is open, or its workers did not answer a lookup in time. | Check the release directory the pointer names exists and is readable, then the worker logs. See [restart](../runbooks/restart.md#4-release-files) and [memory](../runbooks/memory.md#3-tier-2-reads). |
| `release` | No release pointer, or this process could not switch to the release the pointer names (its collection is not in Typesense, or its Tier 2 files cannot be opened); the log says which. A process that switched normally is never reported here. | `./buddy maps:publish --release <id>` for the release the pointer names, or `./buddy maps:rollback` (#41). |

The report names the failing probe and says `failed` or `timeout`. The probe's own reason (`engine-unavailable`, `no-active-release`, `store-missing`, `store-unavailable`, `no-release-pointer`, `release-mismatch`) is in `SearchNotReady.reason`. It is not in the response yet. Stacks 9ecd6838a0 lets a probe publish a reason such as `warming` (Typesense still loading, as against down); readiness will show it once MapsHQ runs a published Stacks release with that change.

## Synthetic checks for StatusHQ (#107)

StatusHQ judges a route check by its status code only. A search that answers 200 with the wrong address, or a release that stopped refreshing, would look healthy to it. So each check is an endpoint that does the checking in the app and answers 503 when what it checks is wrong (`app/Health/monitoring.ts`). They are declared with `.monitor({ expect: [200] })` in `routes/api.ts`, so `buddy hq:sync` registers them with the other routes. They run in-process: no key, no metering, nothing in usage, billing or scraping detection.

| Endpoint | 503 when | What to do |
|---|---|---|
| `GET /api/health/data` | No release is live, or its build finished more than `MAPS_REFRESH_STALE_DAYS` (45) days ago. The body has the release, build, age and counts per country. | Check the monthly refresh (`/admin/builds`, the build report mail). See #42. |
| `GET /api/health/search/na`, `/eu` | The region's known query (one a minute, in turn, from `config/mapshq.ts` → `monitoring.queries`) does not have its expected result in the top three, or failed twice in a row. The body names the query, the rank and the time, and `slow` is true when it took longer than `MAPS_MONITORING_BUDGET_MS` (120 ms): that is reported, not an outage, and lasting slowness has [its own alert](slo.md). | Run the query through `/v1/suggest`; compare with the golden suite (`buddy maps:golden`). A rank problem after a release is a data regression: [roll back](../runbooks/rollback.md#index-release). A time problem: [memory](../runbooks/memory.md). |
| `GET /api/health/tiles` | The hourly tile check found the tiles failed or stale, or did not run in 150 minutes. | Follow `docs/runbooks/tiles.md`. |

Point one StatusHQ monitor at each from a North American and a European location. Each route is rate limited to 60 a minute.

## Load tests and the nightly latency budget (#61)

`buddy maps:loadtest --base-url <url> --profile <smoke|20|50|100> --key <key>` replays typeahead traffic
(every prefix of the golden addresses) and checks ADR 0001's budget: p50 under 20 ms and p95 under 60 ms
in the API, under 0.1% errors. A run ends as soon as more than that have failed (the seventh error of the `50`
profile): it cannot pass any more, and visitors search on the same engine (#262).
With `--release <dir>` it types 20,000 addresses sampled from that built release instead, the corpus of
Benchmark B2 (`docs/benchmarks/b2.md`).

Every Sunday the same workflow also runs the golden queries against the live release, two at a time, and puts
recall by country in the run's summary (#59). To run it by hand:
`buddy maps:golden --base-url <url> --key <key>`, or `gh workflow run load.yml -f relevance=true`.

The searches of the open issues run against production with `gh workflow run load.yml -f checks=true`, and
single ones with `-f queries='mx:reforma 222|:paris'`. Both use the internal key below. Never test with the
home page's demo key: all its visitors share one monthly allowance (#359).

- **The key:** use one from `buddy maps:internal-key`. Its `internal` scope is never metered and never held
  to the team plan's rate (`mapshq.internal.perSecond` instead), so the run measures search rather than
  the limiter. A run with more than 1% of requests refused (429) fails, because refusals answer at once
  and would flatter the percentiles.
- **What is judged:** the API's own time, the sum of the `Server-Timing` stages, when the API sends it.
  The round trip is reported too, but from CI it includes the network to the box.
- **Nightly:** `.github/workflows/load.yml` runs the `50` profile at 04:00 UTC against `LOADTEST_BASE_URL`
  (a repository variable) with the `LOADTEST_API_KEY` secret, and sends `LatencyBudgetExceeded` when the
  budget fails.

## Runbooks

| Situation | Runbook |
|---|---|
| The API is down or not ready; Typesense, release files, Postgres or Redis failing | [restart](../runbooks/restart.md) |
| A deploy or an index release made things worse | [rollback](../runbooks/rollback.md) |
| Suggest is slow; Typesense or the page cache short of memory | [memory](../runbooks/memory.md) |
| Traffic spike or scraping, certificate failure, Cloudflare outage, payment webhook backlog | [traffic](../runbooks/traffic.md) |
| Tile freshness or tile build alerts | [tiles](../runbooks/tiles.md) |
| Telling customers: what to publish on the status page, when, and in what words | [incidents](../runbooks/incidents.md) |
