# Capacity, cost and scaling triggers (#98)

`./buddy maps:capacity` on the host prints what the box uses now: memory by component, the page
cache, each volume, each release on disk, and suggest latency over the last day. It judges the
triggers below and exits non-zero when one is reached. A trigger whose source cannot be read is
reported as unknown.

`RemindCapacityReviewJob` mails the same reading to ops on the first of January, April, July and
October, with what to review: the real cost from the bill, the memory against the budget, and any
trigger reached.

**Not yet measured:** the figures for the loaded production box, and the cost from a real bill. The
costs below are list-price estimates; the memory budget they are compared with is ADR 0001's.

## Estimated monthly cost

| Component | Sizing | Est. Monthly Cost (USD) |
|---|---|---|
| Primary API + Search box (`m7g.xlarge`, 4 vCPU, 16 GiB RAM, 100 GB gp3) | us-east-1 | ~$115 |
| S3 artifacts & encrypted backups (~60 GB) | us-east-1 | ~$2 |
| Cloudflare Workers Paid + R2 tiles/assets | Global edge | ~$6 |
| Optional EU replica (`m7g.xlarge`, eu-central-1, `#99`) | eu-central-1 | ~$125 |
| Optional Routing box (Valhalla `m7g.large` 8 GiB, ADR 0006) | us-east-1 | ~$58 |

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
