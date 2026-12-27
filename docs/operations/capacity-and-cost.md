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

| Component | Budget (ADR 0001) | Measured | Where |
|---|---:|---:|---|
| Typesense, streets | 2.5 GB | 2.45 GB | production, 25 December: 2.92 GB in all, less the next row |
| Typesense, places and the engine itself | 0.5 GB | 0.47 GB | the release's 131,007 places alone in an engine of their own, on a Mac; empty it takes 0.05 GB |
| Bun site, API and workers (cgroups) | 1.66 GB | 1.34 GB | production: API 0.34, site 0.51, two queue workers and the scheduler 0.49 |
| Postgres and Redis | 0.35 GB | 0.10 GB | a rented `m7g.large`: Postgres 0.08 with 15 clients at work, Redis 0.03 with 196,000 keys |
| OS | 0.35 GB | 0.26 GB | the same machine, idle, before anything was installed |
| **Left for page cache on 8 GiB** | **2.8 GB** | **3.5 GB** | 8.13 GB usable, less the rows above |

- **Every part fits its budget, but the address files outgrew theirs.** ADR 0001 expected 2.4 to 2.8 GB
  of Tier 2 files; this release has 5.57 GB. An 8 GiB box would keep about 63% of them in memory, below
  the 75% at which lookups stay under 1 ms. The shared host has 8.0 GB of page cache in use.
- **Postgres and Redis had to be measured elsewhere.** On the shared box they serve every app: 3.3 GB and
  0.43 GB, page cache included. The rented machine ran Ubuntu 24.04 with the settings `config/cloud.ts`
  budgets for (64 MB of shared buffers, 20 connections) and a made-up database of 23 MB; MapsHQ's is
  17 MB. Its Postgres was version 16 and its Redis 7.0, where production runs Postgres 19 and Valkey 9.2.
- **Typesense's figure moves.** It read 3.32 GB on 24 December and 2.92 GB a day later on the same index.

Typesense's cgroup peaked at 7.9 GB since it last loaded the index on 14 December, page cache included.

- **The site was short of memory.** It needs 0.51 GB and was limited to 0.26, so half of it sat in swap.
  It reached its limit 4,423 times in 15 minutes, and pages took over ten seconds when StatusHQ checked
  every route at once. Its limit is now 768M, and `CheckSiteMemoryJob` alerts before this can recur.
- **Part of that is a leak.** The site keeps every request it answers until it restarts, so what it needs
  grows with traffic: from 434 to 719 MB under the tests of 27 December. The cause is fixed in stx and
  Stacks and waits for their releases ([#393](https://github.com/hqorgs/mapshq/issues/393)).
- **So was the API, three days later.** With the answers it keeps since #343 it needs 0.32 GB with hardly
  any traffic and was limited to 0.38. On 27 December, under the accuracy comparison, it answered nothing
  for five minutes ([#393](https://github.com/hqorgs/mapshq/issues/393)). Its limit is now 640M, which
  leaves the site, the API and the workers within their 1.66 GB together.
- **A new version begins with the last one's costly answers.** They are in `engine-answers.sqlite` in the
  release's directory, up to 64 MB of answers. Without them 2 of 6,000 searches ran out of time in the
  first minute after a deploy. The file is a cache: it can be deleted at any time, and goes with its release.
- **Suggest latency on 25 December: p95 about 82 ms, over the 60 ms budget.** Over the 81,074 suggests from 03:00 to 09:00 UTC on
  25 December, 73% took at most 10 ms, 93% at most 50 ms and 96% at most 100 ms. Before 03:00 the router
  told MapsHQ every request took 0 ms, so a `maps:capacity` reading that reaches further back is too low.
- **Under the load test of 27 December p95 is within the budget.** At 50 requests a second, every country
  mixed and 6,000 requests a run, it was 53.0 ms in the API 50 seconds after a deploy and 44.7 ms half an
  hour later, without a failed request ([#343](https://github.com/hqorgs/mapshq/issues/343)). Before new
  versions began with the last one's answers it was 101.5 ms right after a deploy. The first hours of a new
  data release have not been measured: its answers are still to be collected.
- **Disk per release:** 18.5 GB, 11.3 GB of it `prefix-<release>.sqlite`, the index degraded mode answers
  from. Two releases stay on the box, the live one and the one before.
- **`data-disk` is reached:** `/data` is 79% full and `/` 89%. `maps:publish` removes the older release
  before it fetches a new one, so a release still fits.

## During a refresh and under load

Measured on 25 December 2026 on rented machines that serve nothing else, with the same release.

**A refresh** loads the new index beside the live one ([B4](../benchmarks/b4.md)). On an `m7g.xlarge`
Typesense peaked at 5.42 GB with the whole index in one go, and 4.66 GB in four shards. It keeps some of
that memory afterwards, about 105 or 85 MB a refresh, until it restarts. With production's settings and
memory limits, and ten searches a second arriving, it peaked at 4.7 GB ([swap](../benchmarks/swap.md)).

**Under load**, `m7g.xlarge` (4 vCPU, 16 GiB), warm, a minute each, new typing every time
([B2](../benchmarks/b2.md)):

| Requests a second | p95 (ms), text only | p95 (ms), with a place to be near | Refused, text only | Highest CPU | Highest Typesense memory |
|---:|---:|---:|---:|---:|---:|
| 5 | 177 | 581 | 0% | 69% | 2.52 GB |
| 20 | 233 | 653 | 0.2% | 100% | 2.52 GB |
| 50 | 365 | 798 | 2.8% | 99% | 2.53 GB |
| 100 | 418 | 849 | 11.1% | 100% | 2.53 GB |

- **There is no rate at which this machine keeps the 60 ms p95.** At five a second hardly anything queues
  and it is already missed, so more machines of this type do not fix it. The time goes into one kind of
  search: a common street word and one or two letters of the next (`8 Rue d`, 1.5 s).
- **Memory does not depend on the rate.** CPU does: all four cores are busy at times from 20 a second.
- **Not directly comparable with the production figure above.** Production answers a repeated search from
  a cache, and much of its traffic that night was our own checks. These runs never repeat a search.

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

Two optional boxes are still list-price estimates: an EU replica (#99), about $182, and a routing box
(`m7g.large`, ADR 0006), about $58. The replica is an `m7g.xlarge` in Frankfurt ($0.1955 an hour on 27
December, $143), 100 GB of gp3 ($10), an address ($4), Cloudflare's load balancing between the two ($20)
and transfer between regions ($5).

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
