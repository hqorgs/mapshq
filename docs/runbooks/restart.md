# Runbook: the API is down or not ready (#111)

Alerts: `not-ready` (page), `fast-burn` (page). StatusHQ: the API or search monitors failing.

MapsHQ is a tenant of the shared HQ host (`DEPLOY.md`). It runs two app services, `main` and
`api`, as systemd units named `mapshq-main@<release>.service` and `mapshq-api@<release>.service`.
It shares the host's PostgreSQL, Redis and Typesense with the other HQ apps.

## 1. What is failing

```bash
curl -s https://api.mapshq.org/api/health/ready | jq
curl -s -o /dev/null -w '%{http_code}\n' https://api.mapshq.org/api/health/live
```

| `live` | `ready` | Meaning | Go to |
|---|---|---|---|
| no answer or 5xx | no answer | the `api` process is down, or the host or edge is | 2 |
| 200 | 503 naming `search-engine` | Typesense is down or still loading | 3 |
| 200 | 503 naming `address-store` or `release` | the release files or pointer | 4 |
| 200 | 503 naming `database` or `cache` | the host's Postgres or Redis | 5 |
| 200 | 200 | ready now: the alert is about errors, not readiness | 6 |

The alert mail lists what readiness reported at that moment (`unreachable`, `timeout`,
`http 502`, or the failing probes).

## 2. The API process

On the host, from `/var/www/mapshq-main/current`, which is where every `./buddy` below runs too.
It needs `sudo` there: the release belongs to root.

```bash
systemctl list-units 'mapshq-*' --all
journalctl -u 'mapshq-api@*' --since '30 min ago' | tail -100
```

- **Failed or restarting in a loop.** The journal says why. A crash right after a deploy is a bad
  release: [roll it back](rollback.md). Otherwise restart it:
  `sudo systemctl restart 'mapshq-api@*'`.
- **Killed for memory** (`oom-kill` or `memory.high` in the journal): see [memory](memory.md).
- **Running, but `live` does not answer from outside.** Check the edge: Cloudflare's status, and
  that the host's rpx gateway is up (`systemctl status rpx-gateway`). A request straight to the host's
  address is refused by design (origin lockdown, `DEPLOY.md`), so test through the domain.

## 3. The search engine

Which engine serves Tier 1 is `MAPS_ENGINE` (see [engine switch](engine-switch.md)).

**SQLite (`MAPS_ENGINE=sqlite`).** There is nothing to load: the index is the active release's
file under `MAPS_SQLITE_DIR`, and the API is ready once it opens it. If the `search-engine` check
in `/api/health/ready` fails, its reason says which: `no-active-release` (no release is active)
or `engine-unavailable` (the active release's file is missing or will not open). On the host,
`ls -l "$MAPS_SQLITE_DIR"` lists the release files. Republish the live release
(`sudo ./buddy maps:publish --release <live release>`) or roll back ([rollback](rollback.md)). The
first queries after a restart are slower while the page cache fills.

**Typesense (`MAPS_ENGINE=typesense`).**

```bash
sudo ./buddy search:status     # the engine's own answer, its memory, the active release
systemctl status ts-cloud-typesense
journalctl -u ts-cloud-typesense --since '30 min ago' | tail -50
```

**Typesense rebuilds its whole index in memory every time it starts.** While it loads,
`/api/health/ready` reports `search-engine` failing so load balancers can route around a
warming box, and **degraded mode** (ADR 0002, #9) serves `/v1/suggest` and `/v1/search`
from the active release's on-disk `prefix-<release>.sqlite` FTS5 index (prefix and exact
token matching plus Tier 2 house-number resolution, one mistake corrected per word) with
`X-MapsHQ-Degraded: 1` and `Cache-Control: no-store`. It carries 20 uncached searches a second
([measured](../adr/0002-availability.md#amendment-2026-12-25-what-a-real-restart-showed)), and the
API logs `the engine is not serving; searching the index on disk` once when it takes over. If the release has no `prefix-*.sqlite`
artifact, `/v1/suggest` and `/v1/search` answer 503 `unavailable` until Typesense finishes
loading. So:

- **Loading** (the journal shows it reading collections; memory climbing): wait. Do not restart
  it; that starts the load over. The full index took **5 min 43 s** on this host on 2026-12-25,
  and readiness was back 6 min 36 s after the engine stopped. With nothing in the disk cache, as
  after a reboot, allow 8 minutes. Longer than 15 means something else is wrong: with Typesense's
  default settings the load takes 23 to 24 minutes, so check that `TYPESENSE` in `config/cloud.ts`
  is what the engine runs with. All measurements: [B4](../benchmarks/b4.md).
- **Down** (not running, or failing to start): restart it once, `sudo systemctl restart
  ts-cloud-typesense`, and watch the journal. It serves every HQ app on the host: say so in the
  incident.
- **Killed for memory**: see [memory](memory.md) before restarting, or it will be killed again
  when the load finishes.

Post on `status.mapshq.org` as soon as you know a load is under way, with the estimate.

## 4. Release files

`address-store` failing: the Tier 2 files the pointer names are missing or unreadable.
`release`: the pointer is missing, or Typesense serves a different release than the pointer names
(a swap left half done).

```bash
cat /data/maps/current.json
ls -la "$(jq -r .dir /data/maps/current.json)"
```

Publish a release that is complete, `sudo ./buddy maps:publish --release <id>` (it checks every file
against the release manifest before anything moves), or go back with `sudo ./buddy maps:rollback`. See
[rollback](rollback.md#index-release).

## 5. Postgres or Redis

These belong to the host and serve every HQ app. `systemctl list-units '*postgres*' '*redis*'`,
then the journal of whichever failed. If other HQ apps are failing too, it is a host incident: handle it once, for all
of them.

## 6. Ready, but failing requests

`fast-burn` with readiness green means requests are failing with 5xx while every probe passes.

1. Which routes: the alert mail and `request_windows` for the last hour
   (`SELECT route, sum(count), sum(errors) FROM request_windows WHERE window_start >= … GROUP BY route`).
2. What the errors are: BugHQ (`docs/operations/error-reporting.md`) and the request log in LogHQ
   (`docs/operations/logging.md`).
3. Started with a deploy or a release swap: [roll back](rollback.md). The summary of each Deploy run
   says how readiness and searches answered, second by second, while the versions swapped (#491).

## After

When the alert resolves, check `curl -s https://api.mapshq.org/api/health/ready` once more,
close the StatusHQ incident, and note the cause and duration for the monthly review
(`docs/operations/slo.md`).
