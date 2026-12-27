# Runbook: memory pressure and slow suggest (#111)

Alerts: `suggest-p95` (ticket), and the `memory.high` or `oom-kill` lines that other runbooks
send here.

Suggest's latency budget assumes three things fit in memory at once: Typesense's street index,
the Bun processes, and the Tier 2 address files in the page cache. When one grows, the page
cache shrinks first and Tier 2 reads start going to disk. That shows as a slow p95 well before
anything is killed. The budget is in `config/cloud.ts` and ADR 0001.

## 1. Where the time goes

```bash
curl -s https://api.mapshq.org/api/health/ready | jq '.services[] | {name, latencyMs}'
sudo ./buddy search:status                     # on the host, from /var/www/mapshq-main/current
```

- The p95 in the alert is server-side over the last 30 minutes; the request windows break it down
  by window (`request_windows` with route `/v1/suggest`).
- Slow everywhere, with Typesense's probe slow too: Typesense (step 2).
- Typesense fast, suggests with a house number slow: Tier 2 reads (step 3).
- Started with a release going live: the new release is bigger. Compare document counts in
  `search:status` with the previous release; see [rollback](rollback.md#index-release).

## 2. Typesense

```bash
systemctl status ts-cloud-typesense            # memory against its MemoryHigh and MemoryMax
systemctl show ts-cloud-typesense -p MemoryCurrent -p MemoryHigh -p MemoryMax
```

- Near `MemoryHigh`: systemd is reclaiming from it and it slows down. Past `MemoryMax` it is
  killed, and every start reloads the whole index ([restart](restart.md#3-the-search-engine)).
- More than one `streets_*` collection in `search:status`: the live release, plus the one it
  replaced for up to 24 hours after a publish (kept for `maps:rollback`). Each holds a full copy of
  the index. `PruneEngineReleasesJob` drops anything else, and the replaced release once the 24
  hours are over, at its next hourly run. To free the memory sooner, lower
  `release.keepPreviousHours` before that run; rollback then needs a full load.
- One collection and still too big: the index outgrew its budget. Raise the limit in the host's
  configuration only if the host has the room (other HQ apps share it), and record it in ADR 0001's
  budget. Otherwise reduce the index, as #221 did.

## 3. Tier 2 reads

```bash
free -m                                        # buff/cache is the page cache
du -sh "$(jq -r .dir /data/maps/current.json)"  # the Tier 2 files that should fit in it
```

- Page cache much smaller than the Tier 2 files: something else is using the memory. `systemctl
  status 'mapshq-*'` and the other HQ apps' units show each one's share.
- Plenty of page cache, still slow: the lookups are queueing. `MAPS_STORE_WORKERS` (default 2)
  sets how many workers read Tier 2; raise it only if the CPUs are not already busy (`top`).

## 4. The Bun processes

`main` and `api` each have a `MemoryHigh` in `config/cloud.ts` (768M and 640M). Past it the
kernel swaps the process out and makes it wait: pages take seconds while `free` and the log look
normal. The website passes `/v1` and `/api` on to `api` and answers 504 after 30 seconds, so those
fail on both hosts while its own pages load. `CheckSiteMemoryJob` alerts when one needs 85% (warning) or 100% (critical) of its limit,
swapped memory included, or is stalled for 5% or 20% of five minutes. By hand:

```sh
C=$(ls -d '/sys/fs/cgroup/system.slice/system-mapshq\x2dmain.slice/'*.service | tail -1)
grep '^anon ' "$C/memory.stat"; cat "$C/memory.swap.current" "$C/memory.high" "$C/memory.pressure"
```

Without a login on the host: `/v1/suggest` with `debug=1` and a key with the `internal` scope answers
the same figures in `debug_host`, with the engine's memory, the load, and how much of the time
something waited for the CPU, the disk or memory. The `Load test & latency budget` workflow prints
them for a query that ends in `?`.

`anon` plus swap is what it needs. If that is steady and above the limit, raise the limit. A process that
keeps growing until it is killed is a leak: open an issue with the BugHQ and journal evidence,
and restart it meanwhile.

## After

Note what used the memory in the monthly review. If the budget changed, update `config/cloud.ts`,
ADR 0001 and `docs/operations/capacity-and-cost.md` together.
