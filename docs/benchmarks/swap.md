# Refresh under load

Whether people notice when the index is replaced (#41), measured with `buddy bench:swap`. One release
serves through the API while requests arrive at a fixed rate. `buddy maps:publish` then puts the next
release over it, `buddy maps:rollback` puts the first one back, and at the end the engine is killed.
The API server, the publish commands and Typesense are the ones production runs, each its own process.

Every request has to be answered, from the right release, in every phase but the last. The killed
engine is an unplanned restart (ADR 0002): it is reported, not judged.

## Drill on two full releases, 2026-12-25

A scratch r7g.xlarge (4 vCPUs, 32 GiB) set up by `buddy deploy` as production is, with the HQ host's
memory limits for Typesense. Release 2026-12-13.2 was live, and ten uncached searches a second arrived
throughout, every prefix of the golden queries:

| Phase | Took | Searches | Refused (503) | p50 (ms) | p95 (ms) |
|---|---:|---:|---:|---:|---:|
| before | 1 min | 595 | 1.7% | 10 | 311 |
| `maps:publish` 2026-11-18.0 | 33 min 36 s | 19,840 | 0.7% | 17 | 353 |
| published | 3 min | 1,650 | 1.0% | 14 | 303 |
| `maps:rollback`, twice | 173 s and 130 s | 3,200 | 0.6% | 7 to 19 | 100 to 550 |

- **The canary costs searches; the import and the switch do not.** Refusals are searches that found no
  free slot at the engine (#262), and as frequent before the publish as during its import. But 13 of the
  100 searches in the ten seconds before the switch were refused, while the canary's queries kept the
  engine busy too. With a release built since ca04373 those are answered from the index on disk.
- **Two full releases fit.** Typesense's own memory went from 2.4 GB to 4.7 GB. Its cgroup touched the
  7.5 GB soft limit, but the rest of it was page cache, given back with 0.4 s of waiting in all.
- **The switch took 0.3 to 1.3 s.** The rest of a rollback is checking the files and asking the canary.

Not judged here: whether every answer came from the release named at that moment. The benchmark below
checks that, and its run on two full releases is under way.

## Local run, 2026-12-24

macOS on Apple silicon, a handful of streets per release, 20 requests a second:

```bash
./buddy bench:swap --from swap-a --to swap-b --rps 20 --steady 5
```

| Phase | Took | Requests | Failed | From the first | From the next | p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|
| before | 5.0 s | 101 | 0 | 101 | 0 | 8.7 |
| publish | 2.5 s | 49 | 0 | 43 | 6 | 8.3 |
| published | 5.0 s | 100 | 0 | 0 | 100 | 2.7 |
| rollback | 2.3 s | 47 | 0 | 10 | 37 | 7.4 |
| rolled back | 5.0 s | 100 | 0 | 100 | 0 | 16.4 |
| engine killed | 3.3 s | 66 | 66 | 0 | 0 | |
| engine back | 5.0 s | 100 | 0 | 100 | 0 | 17.2 |

These releases carry no `prefix-<release>.sqlite`, the index that answers while the engine is away, so
every request failed until it was back. Built releases carry one.

## Run it on two full releases

On a rented machine with room for both ([runbook](../runbooks/builder.md#run-a-benchmark)):

```bash
MAPS_BENCH_RUN=swap MAPS_BENCH_INSTANCE=r7g.xlarge MAPS_BENCH_FROM=<id> MAPS_BENCH_RELEASE=<id> cloud job:run benchmark
```
