# Service level objectives (#111)

What MapsHQ promises about `/v1`, how it is measured, and who is told when it slips. The
numbers live in `config/mapshq.ts` → `slo`; the code is `app/Slo/slo.ts`.

## Objectives

| Objective | Target | Measured from |
|---|---|---|
| Monthly `/v1` availability | 99.5% of five-minute windows good | request windows and readiness checks, below |
| `/v1/suggest` server-side p95 | 60 ms | the latency buckets of `/v1/suggest`'s request windows |
| `/v1/suggest` server-side p50 | 20 ms | the same buckets |
| Index freshness | the live release built within `refresh.staleDays` (45 days: the monthly refresh and its grace) | the live release's build date, `GET /api/health/data` |

99.5% leaves an error budget of 0.5% of a month: about 3 hours 36 minutes of bad windows in 30
days.

The latency objectives are server-side, from the request arriving at the API to the answer
leaving it. Network time to the caller is not in them. A box in us-east-1 adds about 90 ms for an
uncached European request (#99).

Plans promise their own availability in the SLA (`config/mapshq.ts` → `sla.targets`,
`/legal/sla`): Standard 99.5%, Pro 99.9%, Business 99.95%. Credits are computed from the same
measured availability, below.

## Measurement

**Request windows.** Every `/v1` answer is counted into a five-minute window by route
(`/v1/suggest`, `/v1/search`, `/v1/retrieve`, …), with its latency bucket and whether it was a
server error (5xx). Counts are buffered per process and written every few seconds
(`app/Billing/request-stats.ts`, table `request_windows`). Refusals (401, 403, 429) and other client
errors count as answered: the caller got what the API meant to send.

**Readiness checks.** `EvaluateSloJob` runs every five minutes from the main site's scheduler.
It asks the API site's `GET /api/health/ready` (`API_URL`, or `MAPS_SLO_READINESS_URL`) and records
the answer for the window it opens (table `slo_checks`). The probe runs from the main site, so an
API process that stopped answering is seen even though it records nothing itself.

**A window is bad** when it was not ready, or when nobody evaluated it. Otherwise its badness is
its share of server errors, once it had at least 20 requests (`minRequests`); a quieter window is
judged by readiness alone, so two errors in three requests do not count as an outage.

- Windows before the first check ever recorded are left out: they predate the measurement.
- After that, a window with no check counts as down. A stopped scheduler is not evidence that the
  API was up, and SLA credits err towards the customer.
- The window in progress is never counted; evaluations judge the windows that have closed.

**Availability** for a month is one minus the mean badness of its windows
(`monthlySlo('2026-11')`). The suggest p50 and p95 are read from the month's latency buckets.
Buckets end at 1000 ms; a p95 past that is reported as "over 1000".

## Alerts

Each evaluation computes burn rates: the mean badness of a span of windows divided by the error
budget. A burn rate of 1 spends exactly the month's budget in a month.

| Alert | Fires when | Severity | Runbook |
|---|---|---|---|
| `fast-burn` | burn ≥ 14.4 over the last 60 minutes **and** the last 5 (2% of the month's budget in an hour) | page | [restart](../runbooks/restart.md), then [rollback](../runbooks/rollback.md) |
| `slow-burn` | burn ≥ 6 over the last 6 hours **and** the last 30 minutes (5% in six hours) | ticket | this page; look for a partial failure |
| `not-ready` | readiness failed at two evaluations in a row | page | [restart](../runbooks/restart.md) |
| `suggest-p95` | suggest p95 over 60 ms across the last 30 minutes, with at least 200 requests | ticket | [memory](../runbooks/memory.md) |
| `queue-backlog` | the oldest runnable job has waited more than 15 minutes | ticket | [traffic](../runbooks/traffic.md) (payment webhook backlog) |

The short span stops an alert as soon as the problem is over, instead of an hour later. A
five-minute outage gives a 60-minute burn of 16.7 and pages; its 6-hour burn is 2.8, so it opens no
ticket.

Each alert is mailed once when it starts (`[page] MapsHQ: error budget burning fast`) and once
when it stops (`MapsHQ: error budget burning fast resolved`). The mail names the measurements and
the runbook. What is firing is stored on each check (`slo_checks.firing`), so a restarted scheduler
does not mail again.

### Alerts raised elsewhere

Some failures are caught where they happen rather than by the SLO evaluation:

| Failure | Raised by | Severity | Runbook |
|---|---|---|---|
| Tier 2 files unreadable | the `address-store` readiness check, so `not-ready` above names it | page | [restart](../runbooks/restart.md) (release files) |
| Failed release swap | `PublishReleaseJob`: "MapsHQ release <id>: publish failed", the live release unchanged | ticket | [rollback](../runbooks/rollback.md) |
| Stale index | `app/Data/Refresh.ts`: "MapsHQ data is stale: no published build in 45 days"; `GET /api/health/data` answers 503, which StatusHQ reports | ticket | [builder](../runbooks/builder.md) |
| Host memory, disk, Typesense memory, instance health | `CheckHostResourcesJob`, `CheckTypesenseMemoryJob`, `CheckSiteMemoryJob` and the CloudWatch alarms (#96) | per alarm, in the catalogue | [alerts](../runbooks/alerts.md), [memory](../runbooks/memory.md) |

## Paging policy

Alerts go to the ops address, `MAPS_REFRESH_REPORT_EMAIL`, or `ALERTS_EMAIL` when that is not set
(`sendToOps`, the same address as build and tile alerts). Without either, alerts are only logged.

- **Page**: act now, at any hour. The API is down or failing for a large share of requests.
- **Ticket**: the next working day. Something is spending the budget slowly or is degrading, and
  waiting a few hours costs little.

StatusHQ checks the public endpoints independently (`docs/operations/slos-and-runbooks.md`); an
outage of the whole host, scheduler included, reaches people through StatusHQ, not this mail.

## Known limits

- **A Typesense restart degrades search until the index has loaded.** Degraded mode (ADR 0002,
  #9) answers `/v1/suggest` and `/v1/search` from the release's on-disk prefix index while
  Typesense loads: prefix and exact matches, no typo tolerance, `X-MapsHQ-Degraded: 1`. A
  release without a `prefix-*.sqlite` artifact still answers 503 until the load ends. See
  [restart](../runbooks/restart.md).
- **On the SQLite engine (`MAPS_ENGINE=sqlite`, #224) a restart has no load phase.** The index is
  the release's file on disk, ready once it opens; the first queries after a restart are slower
  while the page cache fills.
- **Production cold start is not measured yet.** On a development machine Typesense takes about 15 s
  to answer again with 200,000 streets loaded (`docs/benchmarks/b4.md`). ADR 0001 estimates 20 to 70
  minutes for the full street index, and benchmark B4 on the production box (#7) will replace that.
- **One host.** MapsHQ is a tenant of the shared HQ host (`DEPLOY.md`); a host failure takes every
  HQ app down at once.

## Monthly review

On the first working day of the month, after `ComputeSlaJob` has run (01:00 UTC on the 1st):

1. `monthlySlo` for the month: availability, bad windows, suggest p50 and p95.
2. The SLA periods it recorded (`sla_periods`) and their credits. Each credit is applied to the
   team's Stripe customer balance, which Stripe takes off the next invoice; `credit_reference` is
   the balance transaction. A credit that could not be applied (no Stripe customer, a Stripe
   error) has `applied_cents` below `credit_cents` and is applied by the next run.
3. Every page and ticket of the month, with its cause and the action taken.
4. Whether the objectives or alert thresholds should change. A change goes in
   `config/mapshq.ts` and this page together.

If an incident review finds a month's measurement wrong (a probe that failed while the API served
normally, say), rerun the SLA job with the corrected figure:
`ComputeSlaJob` with `{ month, measuredAvailability, p95LatencyMs }`. Only the difference from
what was already credited reaches each team's balance.

Request windows and checks are kept 90 days (`retentionDays`) and pruned daily by
`PruneExpiredDataJob`.
