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

## With the index on disk beside a slow engine, 2026-12-29

The same benchmark (r7g.xlarge, 20 requests a second), with the index on disk asked once the engine has been silent for a
second (490915b9):

| Phase | Took | Requests | Failed | Degraded | From 2026-12-16.16 | From 2026-12-16.17 | p50 (ms) | p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| before | 2.0 min | 2,401 | 0 | 16 | 2,401 | 0 | 9 | 229 |
| publish | 45.0 min | 54,009 | 158 | 2,092 | 53,840 | 11 | 15 | 528 |
| published | 2.0 min | 2,400 | 0 | 4 | 0 | 2,400 | 9 | 159 |
| rollback | 3.0 min | 3,633 | 3 | 30 | 14 | 3,616 | 9 | 212 |
| rolled back | 2.0 min | 2,400 | 0 | 13 | 2,400 | 0 | 9 | 212 |
| engine killed | 20.0 min | 23,997 | 0 | 23,056 | 23,997 | 0 | 7 | 41 |
| engine back | 2.0 min | 2,400 | 0 | 4 | 2,400 | 0 | 9 | 141 |

- **Half as many failures in the publish**, 0.3% of its requests, and still not none.
- **Both indexes were late in these.** They failed after 2.0 seconds at the median: one waiting for the engine, and one
  that the index on disk may take. Without an engine and without an import it failed none of 23,997 requests.
- **What is not known yet** is whether a few long halts cause them or the import all along. The benchmark records that now.

## With the download written as it arrives, 2026-12-29

The benchmark again before (run 20261229t050418z, 0b3989b3) and after the download was made to reach the disk steadily
(run 20261229t070817z, 35a1a5aa; on main as f8923ee6), with the same machine type, releases and load. The second also has a
few small changes to search that were made in between. Only the phases that failed something:

| Phase | Run | Took | Requests | Failed | Degraded | p50 (ms) | p95 (ms) | p99 (ms) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| publish | before | 43.2 min | 51,895 | 180 | 1,909 | 13.4 | 481.2 | 1,678.8 |
| publish | after | 44.6 min | 53,569 | 20 | 1,098 | 11.8 | 311.2 | 619.3 |
| rollback | before | 3.0 min | 3,568 | 0 | 5 | 8.3 | 162.1 | 563.3 |
| rollback | after | 3.0 min | 3,551 | 2 | 12 | 9.0 | 180.5 | 558.5 |

- **The download cost the most.** 149 of the 180 failures fell in the 464 seconds in which the release was fetched. Linux
  kept it in memory and wrote 1.5 GB at a time, and searches that had to read waited. After the change none fell there.
- **The import still fails some.** The disk is at its limit for much of it: the engine writes about 250 GB to load the release.
- **Some searches fail again and again.** Six of the 20 had failed in the run before as well, at the same point of the load.
  They come in clusters: a search that is a lot of work, and those that arrive just behind it.
- **A rollback reads the whole release to check it**, at the disk's limit for nearly three minutes.

## The same two trial builds with reasons, 2026-12-29

The benchmark of 28 December again (r7g.xlarge, 20 requests a second), now recording why a request failed:

| Phase | Took | Requests | Failed | Degraded | From 2026-12-16.16 | From 2026-12-16.17 | p50 (ms) | p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| before | 2.0 min | 2,400 | 2 | 7 | 2,398 | 0 | 8 | 175 |
| publish | 43.3 min | 51,963 | 319 | 1,589 | 51,631 | 13 | 13 | 443 |
| published | 2.0 min | 2,400 | 0 | 6 | 0 | 2,400 | 9 | 213 |
| rollback | 3.0 min | 3,606 | 1 | 3 | 12 | 3,593 | 9 | 173 |
| rolled back | 2.0 min | 2,400 | 1 | 12 | 2,399 | 0 | 7 | 180 |
| engine killed | 18.2 min | 21,876 | 0 | 21,015 | 21,876 | 0 | 6 | 35 |
| engine back | 2.0 min | 2,400 | 0 | 6 | 2,400 | 0 | 7 | 158 |

- **All 323 failures have one reason:** the engine did not answer within the request's 1.5 seconds. None found it
  without a free slot, and none came from the switch. 319 fell in the import, none of them in its last minute.
- **What changes:** the index on disk was asked only where the engine was down or had no slot free. It is now also
  asked beside an engine that is slow, with 500 ms left. That is not measured here yet.

## Benchmark on two trial builds, 2026-12-28

`bench:swap` on a rented r7g.xlarge (4 vCPUs, 32 GiB) that ran the engine, the API, the publish and the
load, at 20 requests a second. Both releases are trial builds of all 38 countries, none of them published,
and carry an index on disk that can answer when the engine has no room (ca04373):

| Phase | Took | Requests | Failed | Degraded | From 2026-12-16.16 | From 2026-12-16.17 | p50 (ms) | p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| before | 2.0 min | 2,401 | 1 | 27 | 2,400 | 0 | 8 | 199 |
| publish | 43.4 min | 52,050 | 259 | 1,848 | 51,778 | 13 | 14 | 466 |
| published | 2.0 min | 2,400 | 0 | 1 | 0 | 2,400 | 8 | 187 |
| rollback | 3.0 min | 3,567 | 0 | 4 | 12 | 3,555 | 8 | 155 |
| rolled back | 2.0 min | 2,400 | 2 | 12 | 2,398 | 0 | 7 | 157 |
| engine killed | 17.8 min | 21,379 | 0 | 20,529 | 21,379 | 0 | 6 | 35 |
| engine back | 2.0 min | 2,400 | 0 | 3 | 2,400 | 0 | 7 | 182 |

- **0.5% of the requests failed during the publish**, against 10% three days earlier with releases that had
  no such index. All were refused with 503. The report did not say why; since then it does.
- **Rolling back failed no request, and neither did a killed engine.** The index on disk answered for 17.8 minutes.
- **No answer came from the wrong release**, and the two never answered side by side.
- **It does not pass yet:** a refresh has to complete with no failed request (#41).

## Benchmark on two full releases, 2026-12-25

`bench:swap` on a rented r7g.xlarge (4 vCPUs, 32 GiB) that ran the engine, the API, the publish and the
load, at 20 requests a second. It checks the release each answer came from:

| Phase | Took | Requests | Failed | Degraded | From 2026-11-18.0 | From 2026-12-13.2 | p50 (ms) | p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| before | 2.0 min | 2,400 | 363 | 36 | 2,037 | 0 | 71 | 917 |
| publish | 36.8 min | 44,159 | 4,477 | 750 | 39,672 | 10 | 17 | 645 |
| published | 2.0 min | 2,400 | 6 | 0 | 0 | 2,394 | 4 | 96 |
| rollback | 3.4 min | 4,070 | 4 | 2 | 7 | 4,059 | 4 | 111 |
| rolled back | 2.0 min | 2,400 | 3 | 0 | 2,397 | 0 | 12 | 281 |
| engine killed | 15.5 min | 18,625 | 110 | 17,917 | 18,515 | 0 | 7 | 379 |
| engine back | 2.0 min | 2,400 | 8 | 0 | 2,392 | 0 | 5 | 86 |

- **No answer came from the wrong release.** The two never answered side by side: both served for 0 ms
  at the publish and 0 ms at the rollback.
- **Rolling back under load works.** It took 3.4 minutes and 4 of 4,070 requests failed.
- **It does not pass, because requests failed.** All were refused with 503. 15% failed in the two minutes
  before the publish, when nothing was cached, and 10% during it. After the publish it was at most 0.3%.
  The import is not the main cause, since the phase before it was worse. The engine cannot keep up with
  20 uncached searches a second beside the load generator ([b2.md](b2.md), #262).
- **A killed engine takes 15.5 minutes to come back** with a full release. The index on disk answered
  99.4% of the requests in that time, marked as degraded.

Both releases were built before ca04373, so a search the engine had no room for was refused. Releases
built since carry an index on disk that can answer those searches too.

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

## With 128 MB of memory per write buffer, 2026-12-29

The engine writes what it loads to disk in small files, and merges them again and again. With `db-write-buffer-size` at 128 MB
there are fewer to merge. The same machine type, releases and load; three runs with the setting, two of them with other changes
too. The setting is not in production yet, as it takes a restart of the engine.

| Run | With | `maps:publish` | Written | Minutes at the disk's limit | Failed in the publish | p95 (ms) | p99 (ms) | Failed in the rollback |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 20261229t070817z | nothing new | 44.6 min | 269 GB | 22.1 | 20 of 53,569 | 311 | 619 | 2 of 3,551 |
| 20261229t091303z | the buffer | 36.1 min | 97 GB | 4.6 | 16 of 43,330 | 175 | 523 | 4 of 3,561 |
| 20261229t091445z | the buffer, and files checked gently | 34.9 min | 96 GB | 4.4 | 22 of 41,828 | 163 | 479 | 0 of 3,531 |
| 20261229t103315z | both, and no search on disk that nobody waits for | 35.4 min | 97 GB | 4.6 | 17 of 42,463 | 169 | 512 | 0 of 3,661 |

- **A third of the writing, and 95% of searches under 180 ms** instead of 311. The publish takes nine minutes less.
- **As many failures as before.** The disk was not what held these up.
- **They come at the same few addresses in every run**: `144 west canton street`, `3 saint charles street`, `101 calle doctor mi`.
- **The load typed them as nobody does.** One address came after another, 20 letters a second, so all the prefixes of a costly
  one arrived within a second and waited for each other. From the next run on, four people type side by side, five letters a
  second each, as in `maps:loadtest` (#343). The searches are the same; figures from then on are not to be compared with these.

## Typed at a person's speed, 2026-12-29

Run 20261229t121658z: the same machine type, releases and load, 128 MB of memory per write buffer, and four people who type
five letters a second each, instead of one address after another at 20 letters a second.

| Phase | Took | Requests | Failed | Degraded | p50 (ms) | p95 (ms) | p99 (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|
| before | 2.0 min | 2,401 | 0 | 3 | 8.3 | 139 | 473 |
| publish | 35.5 min | 42,624 | 1 | 149 | 9.2 | 125 | 400 |
| published | 2.0 min | 2,400 | 0 | 3 | 8.4 | 112 | 510 |
| rollback | 2.9 min | 3,531 | 0 | 6 | 8.7 | 128 | 480 |
| rolled back | 2.0 min | 2,400 | 0 | 4 | 8.5 | 135 | 457 |
| engine killed | 18.4 min | 22,028 | 0 | 21,157 | 7.0 | 33 | 116 |
| engine back | 2.0 min | 2,400 | 0 | 7 | 7.0 | 128 | 400 |

- **Searches are as fast during the publish as before it.**
- **One search failed: `144 west cvanton st`**, mistyped, with five earlier and later prefixes of the same address running beside
  it and the processors 91 to 97% busy. The engine and the index on disk were both out of time, and the index threw away what it
  had found. Since then it answers with that, marked as degraded, as the engine already did. The next run shows whether that is enough.

Run 20261229t140827z, the same with that change: **3 of 41,287 failed** (`101 calle doctor mi`, `144 west ca`,
`144 west cvanton st`), p95 132 ms, p99 412 ms, and none failed in any other phase. So it was not enough. All three came within
41 seconds, while the disk took 78 to 149 MB/s of writes: one read of the index then lasts longer than the whole second it
has, and the time was looked at only between reads. Since then it is looked at after every row, and the rows read by then are
the answer. They come most important first.

Run 20261229t160153z, the same with that: **1 of 41,644 failed** (`144 west ca`), p95 132 ms, p99 404 ms, and none failed in
any other phase. It had failed at the same moment of the run before, as the load repeats its order. The disk was not the
reason: the machine waited for it 2% of the time, and its processors were 80 to 97% busy, with other prefixes of the same
address running beside it. The index on disk was asked after a second and had one second. Next it is asked after 0.6 seconds
and has 1.4, while the engine's answer is still taken first for a second.

Run 20261229t182853z, the same with that: **2 of 41,661 failed** (`åled halland`, `9 anna-louisa-karsch-str`), p95 130 ms, p99
415 ms, and none failed in any other phase. So more time was not what they lacked. Neither is a costly search: eleven prefixes
of `144 west canton street` had come within three seconds, held the engine's four slots and all three readers of the index on disk
for over a second each, and these two waited behind them. A search was also tied to one reader when it came, though another
was free sooner. Next the readers take searches from one queue, and one that has an answer stops after 0.3 seconds while
others wait.

Run 20261229t202018z, the same with that: **no request failed in any phase, 75,850 in all.** The publish took 34.2 minutes and
41,057 requests, 220 of them degraded, p95 132 ms, p99 422 ms; the rollback 2.9 minutes and 3,511 requests, 26 degraded.
The four runs before it had one to three failures each, so a run without any may have some luck in it. What the last two runs
failed on, waiting behind another person's searches, is what the readers' queue takes away.

The live engine does not have the 128 MB write buffers yet, which all runs of this section used.
