# ADR 0002: Availability on a single box

- Status: accepted (decision by Chris, 2026-12-01). Restart times measured on 2026-12-25 (benchmark B4, #7).
- Issue: #9

## Context

MapsHQ serves typeahead from one EC2 box. Typesense keeps the street index in RAM and rebuilds it
from disk on every start, and answers nothing until it has. For the 15.5 million documents served
today that takes **5 min 43 s on the HQ host**, 7 min 51 s after a clean stop and 8 min 15 s after
`kill -9` on a scratch machine whose disk cache was empty ([B4](../benchmarks/b4.md)). This was
decided on an estimate of 20 to 70 minutes; with Typesense's default settings it takes 23 to 24. The Tier 2 store (house
numbers, postcodes, reverse cells) is read-only SQLite on disk and is available immediately.

## Decision

**Planned events** (index refresh, Typesense upgrade, OS patching) use a **replacement instance**:
a second box is launched, imports with no traffic, is canaried, takes over the address, and the old
box is terminated. No user-visible downtime. Mechanism: stacksjs/ts-cloud#261 (C12), used by #41.

**Unplanned restarts** (crash, host failure, reboot) use **degraded mode**: while Typesense is not
ready, `/v1/suggest` and `/v1/search` are answered from an on-disk street-prefix index built from
the same release artifacts, and responses carry `X-MapsHQ-Degraded: 1`.

Degraded mode also answers a search that a running Typesense had no slot free for within 300 ms (#262),
provided the file on disk bounds its reads (`StreetIndex.boundedReads`, files built since `ca04373`). A
search Typesense started and did not finish in time is still refused: its time is up.

## Amendment, 2026-12-08: in-place refresh on the shared host

MapsHQ moved onto the shared HQ host on 2026-12-07 (`DEPLOY.md`), so there is no box of its own to
replace. Planned index refreshes are done in place (#41): the new release is imported into a
collection beside the live one, canaried, and switched by the release pointer, which every API
process follows atomically. Peak memory during a refresh is two copies of the index, and the
replaced release stays loaded for 24 hours for an instant rollback. Typesense upgrades and host
patching are host events, shared with the other HQ apps, and restart Typesense: degraded mode
answers until the index has loaded again, as after an unplanned restart.

## Options considered

| Option | Extra monthly cost | Effort | Failure modes | Latency |
|---|---|---|---|---|
| A. Accept the outage | $0 | none | every unplanned restart is a 6 to 9 minute outage | unchanged |
| **B. Degraded mode (chosen)** | $0 (11 GB more disk per release) | medium: one more artifact and a fallback path | lower quality while degraded: prefix only, no typo tolerance, simpler ranking | p50 15 to 20 ms and p95 200 to 350 ms while degraded, against a p95 target of 60 ms |
| C. Warm standby box | about $120 (a second m7g.xlarge) | medium: health checks, address switch | two boxes to keep in step | unchanged |

## Consequences

- The release build (#37, #39) emits one more artifact per release: `prefix-<release>.sqlite`, an
  FTS5 table over folded street and place names with the same ids as Tier 1, so results resolve
  through the same Tier 2 lookups and formatter.
- The search core (#46, #53) routes through the `StreetIndex` interface (#14); the degraded index
  is a second implementation of it that passes the same conformance suite, minus typo cases.
- Readiness (#68) reports `degraded` rather than `down` while Typesense loads; StatusHQ (#106,
  #107) shows the API as degraded, not down.
- SLOs and runbooks (#111) state the degraded window and quality; the restart time is taken from B4.

## Amendment, 2026-12-25: what a real restart showed

A system update restarted Typesense on the HQ host at 06:02 UTC, and degraded mode did not take over:
most searches failed until the index had loaded. Two faults kept requests from the index on disk
(#276). With those fixed, a drill on a full release showed a third: the index could not carry the
traffic. It scored every match before picking twenty, so a short prefix read millions of rows, and one
worker answered everything.

The file now holds its rows most important first and its filters as terms, so a search reads a few
hundred rows whatever it matches, and up to three workers share the searches. Uncached searches
against 15.5 million documents, with the engine stopped and the disk cache emptied first:

| Index file | Searches a second | Answered | p50 | p95 |
|---|---:|---:|---:|---:|
| built before this, code before this | 5 | 1% | | |
| built before this | 5 | 95% | 40 to 55 ms | 820 ms to 1 s |
| built since | 5 | 100% | 15 to 30 ms | 270 to 350 ms |
| built since | 20 | 99.8% | 15 to 18 ms | 200 to 260 ms |
| built since, the engine loading beside it | 10 | 100% | 12 to 15 ms | 190 to 230 ms |

The 5 of 2,201 that failed at 20 a second came in the first half minute, from an empty cache. With
whole queries it finds the right address first for 96.5% of 1,000 golden queries, as the earlier file
did (96.6%); what it lacks is typo tolerance. Files built before the change are still read, so the
release live on that day gets the second row and the next one built gets the others.

Releases built from here on also carry a list of their words, so the index on disk corrects one mistake in a word
of five letters or more, as Typesense is set to (#224). A mistyped address is then found while degraded as well.

## Amendment, 2026-12-08: optional EU replica in eu-central-1 (#99)

When European uncached traffic justifies a second serving box, MapsHQ adds an `eu-replica`
environment (`config/cloud.ts`, `eu-central-1`) running the `api` site with Typesense and Tier 2
only (accounts, billing, and dashboard remain on the `us-east-1` primary):

- **Failover & unplanned restarts:** Cloudflare geo-steering routes European callers to
  `eu-central-1` and fails over automatically to `us-east-1` (and vice versa) within one health
  check interval (~30 s) whenever either box fails `/api/health/ready`, eliminating single-box
  unplanned-restart outages while degraded mode (`prefix-<release>.sqlite`) remains the safety net
  if both regions restart simultaneously.
- **Data path (decided 2026-12-20):** the replica has no database of its own. It reaches the
  primary's Postgres and Redis over a private, encrypted link (`DB_HOST` and `REDIS_URL` as the
  replica's secrets), chosen over a streaming read replica because every write on the `/v1` path
  then works unchanged: usage counters flush to the primary every 10 seconds, and quota
  admissions are taken from the primary's Redis in blocks (`MAPS_METERING_LEASE_SIZE`, 50 on the
  replica), so limits hold across both boxes with one round trip across the Atlantic per block.
  Every box uses the same cache prefix (`config/cache.ts`; the environments' `CACHE_PREFIX` is not
  read), which is what makes the admissions and entitlement caches shared; state about one box,
  such as a release prepare, carries the box's region in its key.
  On a replica the scheduler runs only what concerns its own box (IP database, engine releases,
  Typesense and host checks); everything else, backups included, runs once on the primary.
  The link is a WireGuard tunnel ts-cloud sets up on each replica deploy
  (`environments['eu-replica'].link`, stacksjs/ts-cloud#277): only public keys cross, the primary
  accepts Postgres and Redis from the replica's tunnel address alone, the replica's `DB_HOST` and
  `REDIS_HOST` point through it, and a deploy stops when either does not answer. The replica
  site's own processes (no `migrate`, its own queue for `PrepareReleaseJob`) come from
  stacksjs/ts-cloud#276. Both are unreleased; until then nothing here provisions the replica.
  Once, after the first link, the primary's Postgres needs a restart to listen on the tunnel.
- **Key & entitlement consistency:** The replica checks keys, entitlements and suspensions
  through the framework's own in-process caches, held for at most 30 seconds
  (`config.auth.apiKeys.cacheTtlSeconds`; entitlements 60 seconds). The primary pushes a signed
  `POST /api/internal/replica/invalidate` (`app/Support/replicaCache.ts`) on a key revocation or
  rotation, a subscription change, a quota grant, and a suspension or reinstatement, and the
  replica forgets them at once. Without the push, for example when it fails, the delay is the
  cache lifetime.
- **Release rollout consistency window:** Multi-box publishing (`app/Data/replicaPublish.ts`)
  downloads, verifies, and loads the release on every box before flipping any pointer, then flips
  pointers sequentially within a 60-second consistency window (`MAX_POINTER_SKEW_MS = 60_000`) and
  rolls back already-flipped boxes on any activation failure. `buddy maps:publish` and
  `PublishReleaseJob` drive it (`app/Data/remoteBox.ts`): this box in process, each replica over
  its signed `/api/internal/release/*` routes, where the prepare runs as a queued job the
  primary polls.
- **Monthly cost delta:** about \$182 on demand (`app/Support/capacity.ts` `EU_REPLICA_COST_USD`):
  `m7g.xlarge` \$143, 100 GB gp3 \$10, public address \$4, Cloudflare Load Balancing with
  geo-steering \$20, transfer between regions \$5. Until 27 December this said \$88 for an
  `m7g.large` with 30 GB of disk. Measured since, that is too small: a refresh takes Typesense to
  5.4 GB beside 5.6 GB of address files, and two releases take 37 GB of disk.
