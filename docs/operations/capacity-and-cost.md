# Capacity, cost and scaling triggers (#98)

`./buddy maps:capacity` on the host prints what the box uses now: memory by component, the page
cache, each volume, each release on disk, and suggest latency over the last day. It judges the
triggers below and exits non-zero when one is reached. A trigger whose source cannot be read is
reported as unknown.

`RemindCapacityReviewJob` mails the same reading to ops on the first of January, April, July and
October, with what to review: the real cost from the bill, the memory against the budget, and any
trigger reached.

## Measured on the production box

24 December 2026, with release `2026-12-13.2` live (15.2 million streets, 303.8 million addresses). The
box is an `r8g.xlarge` (4 vCPU, 32 GiB) that MapsHQ shares with about 60 other apps' databases and
services, so the budget is judged per component, not on the whole host.

| Component | Budget (ADR 0001) | Measured |
|---|---:|---:|
| Typesense, streets and places (active) | 3.0 GB | 3.32 GB, 11% over |
| Bun site, API and workers (cgroups) | 1.66 GB | 1.34 GB: API 0.34, site 0.51, two queue workers and the scheduler 0.49 |
| Postgres and Redis | 0.35 GB | shared by every app: 3.3 GB and 0.43 GB, page cache included; MapsHQ's database is 17 MB |
| OS | 0.35 GB | not separable on the shared box |
| Left for page cache | 2.8 GB | 6.4 GB in use as page cache, 11.3 GB available |

Typesense's cgroup peaked at 7.9 GB since it last loaded the index on 14 December, page cache included.

- **The site was short of memory.** It needs 0.51 GB and was limited to 0.26, so half of it sat in swap.
  It reached its limit 4,423 times in 15 minutes, and pages took over ten seconds when StatusHQ checked
  every route at once. Its limit is now 768M, and `CheckSiteMemoryJob` alerts before this can recur.
- **Suggest latency: not known.** The router told MapsHQ every request took 0 ms in production, so the
  request windows held no real latency for the 197,000 requests up to this date. Measure it again once
  the Stacks release that times requests is live.
- **Disk per release:** 18.5 GB, 11.3 GB of it `prefix-<release>.sqlite`, the index degraded mode answers
  from. Two releases stay on the box, the live one and the one before.
- **`data-disk` is reached:** `/data` is 79% full and `/` 89%. `maps:publish` removes the older release
  before it fetches a new one, so a release still fits.

Not measured yet: memory and CPU at a set request rate, which needs the load test on a box that does not
also serve the other apps.

## Monthly cost, from the bill

AWS Cost Explorer, 17 to 24 December 2026, before credits, times 30.4 / 7. The first two rows pay for
the shared box, not for MapsHQ alone.

| Item | Per month (USD) |
|---|---:|
| `r8g.xlarge` on a one-year savings plan, nothing upfront ($0.156 an hour) | $114 |
| The same on demand ($0.236 an hour) | $172 |
| Volumes, 120 GB gp3 | $10 |
| Snapshots | $12 |
| Public IPv4 address | $4 |
| S3, every bucket of the account | $3 |

- **A full index build costs about $4:** `m7gd.4xlarge` on demand at $0.8543 an hour, about four hours. The
  report prices each build at `MAPS_BUILDER_HOURLY_COST`.
- **All index and tile builds in December** came to $38 for 51 machine hours, trials and failures included.
- **The savings plan** saves 34% and was used to 99.95%.
- **Cloudflare** is billed apart and is not in these figures.

Two optional boxes are still list-price estimates: an EU replica (`m7g.xlarge`, #99), about $125, and a
routing box (`m7g.large`, ADR 0006), about $58.

## Scaling triggers

| Trigger | Threshold | Measured by | Next step |
|---|---|---|---|
| `memory-headroom` | under 15% of memory available | `MemAvailable` in `/proc/meminfo` | twice the memory (`r7g` for `m7g`), or Postgres off the box |
| `typesense-memory` | 75% of the host's memory; a warning over ADR 0001's 3 GB | `typesense_memory_active_bytes` | twice the memory, or North America and Europe on a box each (#99) |
| `data-disk` | a volume 70% full | `statfs` of `/` and `/data` | drop superseded releases, then grow the volume |
| `suggest-p95` | the 60 ms budget missed over the last day, with at least 200 suggests | the request windows ([slo.md](slo.md)) | [the memory runbook](../runbooks/memory.md); then a larger or dedicated search instance, or the EU replica for European traffic |

These say it is time to plan. The alerts that say something is wrong now fire later, at 80 to 90%
([alerts.md](../runbooks/alerts.md)).

Cloudflare is watched by hand: past 50 million Worker requests a month, review the edge cache times
(#62) and the per-key limits (#67).

## What a new region costs

Tier 1 takes about 114 bytes of Typesense memory per street and Tier 2 about 8.6 bytes of disk and
page cache per address (B1 and B5, ADR 0001). A country of 500,000 streets and 10 million addresses
adds about 57 MB of index and 86 MB of files. [The coverage roadmap](../roadmap/coverage.md) has the
figures per country.
