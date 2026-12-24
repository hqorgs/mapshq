# Refresh under load

Whether people notice when the index is replaced (#41), measured with `buddy bench:swap`. One release
serves through the API while requests arrive at a fixed rate. `buddy maps:publish` then puts the next
release over it, `buddy maps:rollback` puts the first one back, and at the end the engine is killed.
The API server, the publish commands and Typesense are the ones production runs, each its own process.

Every request has to be answered, from the right release, in every phase but the last. The killed
engine is an unplanned restart (ADR 0002): it is reported, not judged.

**Not yet measured on two full releases.** The run below checks the method with two tiny ones.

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
