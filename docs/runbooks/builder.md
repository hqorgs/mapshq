# Runbook: build an index release on the builder machine (#38)

A full index build needs a machine of its own: about 64 GB of memory, 16 vCPUs and fast local
disk for DuckDB's spill. The serving host never builds. Each build rents one EC2 machine
(`config/cloud.ts`, `jobMachines['index-build']`, which runs `scripts/index-build.sh`), builds,
gates and uploads the release to `s3://mapshq-artifacts/releases/`, then shuts itself down.
The host sends the script it has; that checks out the commit to build and hands over to the commit's own.

A release the gate refused, or whose build broke after it was assembled, goes to
`s3://mapshq-artifacts/jobs/refused/` instead and is deleted after 30 days. Nothing publishes from
there. To look at one: `buddy maps:fetch --refused --release <id> --kinds streets,places,gate`.
To ask one the search questions the open issues wait on, fetch all of it on a rented machine and run
`buddy bench:checks --release <id> --out checks.json` (`MAPS_BENCH_RUN=checks` in `scripts/benchmark.sh`).
`buddy bench:recall --release <id> --out recall.json` (`MAPS_BENCH_RUN=recall`) asks it for addresses that
businesses give of themselves in Overture's places, which it was not built from, and says by country how
many it finds and whether a miss is a gap in the open data (#319).

## Start a build

On the production host, from the API release directory (it has the keys and knows the commit it
runs):

```bash
R=$(readlink -f /var/www/mapshq-api/current)
sudo systemd-run --quiet --wait --pipe --collect -p WorkingDirectory=$R -p EnvironmentFile=$R/.env \
  -p Environment=PATH=/usr/local/bin:/usr/bin:/bin $R/buddy maps:build:remote --release 2026-11-18.0
```

- `--countries FR,DE` builds some countries only: a trial. Its gate compares only those, and the
  release is kept under `jobs/refused/` and never published, also when it passes.
- `--spot` rents a Spot machine: about a third of the price, but AWS may take it back mid-build
  (the reaper then fails the build with "instance-terminated-no-capacity"). Full builds run on-demand.
- `--commit <sha>` builds another commit than the one deployed.

A scheduled refresh (#42) does the same when `MAPS_REFRESH_ENABLED=true`: production sets
`MAPS_REFRESH_BUILDER=remote`.

From a laptop with the production keys, `cloud job:run index-build` starts the same machine
(`MAPS_BUILD_RELEASE`, `MAPS_BUILD_COUNTRIES`, `MAPS_BUILDER_MARKET`, `MAPS_BUILDER_COMMIT` set in the
environment), but no build row records it; ops still gets its outcome by mail.

## Follow it

```bash
cloud job:status index-build                  # every run, newest first, with its last log line
cloud job:status index-build --run <run>      # one run
cloud job:logs index-build --run <run> --full # the whole log, once the run ended
```

The admin builds page shows the build row: `staging` while the machine works, then the outcome. It
also shows the machine, when it last reported and its last ten log lines, copied from the run's
heartbeat every ten minutes. A machine silent for 90 minutes is terminated.

Three countries are built at once, the longest first (`MAPS_BUILD_WORKERS`, #369). With one at a
time a full build took 7.3 hours. The build's report says how long each country took, and the admin
builds page shows it beside the country's steps.

## Run a benchmark

`jobMachines.benchmark` rents a machine of a serving type instead, loads a published release into a
Typesense of its own and measures it (`scripts/benchmark.sh`): B2, search latency
([b2.md](../benchmarks/b2.md)), B4, refresh cycles and restarts ([b4.md](../benchmarks/b4.md)), or a
refresh under load ([swap.md](../benchmarks/swap.md)).

```bash
MAPS_BENCH_RUN=latency MAPS_BENCH_INSTANCE=r7g.large MAPS_BENCH_RELEASE=2026-12-13.2 cloud job:run benchmark
```

`MAPS_BENCH_RUN` is `latency`, `latency-sqlite`, `latency-prefix`, `answers`, `answers-prefix`, `checks`, `recall`, `refresh-sharded`, `refresh-whole` or `swap`, which also needs the
release that serves first in `MAPS_BENCH_FROM`. `MAPS_BENCH_REFUSED=1` measures trial builds, which the gate refused. The reports are in
`s3://mapshq-artifacts/jobs/benchmark/<run>/` when it ends, and `ReapBuilderJob` mails ops and cleans up as
for a build. The production API is not involved.

## When it ends

`ReapBuilderJob` runs every ten minutes on the host. For each run that is over it:

- terminates the machine: finished, silent for `silenceMinutes` (90), nothing new in its log for three hours
  (`STILL_HOURS` in `app/Data/RemoteBuild.ts`: a build that hangs goes on reporting), or older than
  `maxAgeHours` (24);
- removes security groups and key pairs runs leaked;
- reads the builder's own record of the build (`jobs/index-build/<run>/builds.json`) and copies its
  status, gate and steps onto the build row, or fails the row with the builder's error and the last
  lines of the log;
- mails the build report (per-country diff, duration, cost at `MAPS_BUILDER_HOURLY_COST`) to ops;
- queues `PublishReleaseJob` for a release that passed its gate when `MAPS_REFRESH_PUBLISH=auto`.

With `approval` (the default), publish by hand when the report looks right:

```bash
sudo systemd-run ... $R/buddy maps:publish --release 2026-11-18.0
```

`maps:publish` fetches the release from the bucket, verifies its checksums, loads it beside the
live one, runs the canary (golden queries of every country) and switches only if it passes.
`docs/runbooks/rollback.md` goes back.

With regional replicas (`MAPS_REPLICA_URLS` and `MAPS_REPLICA_SECRET` on the primary, the same
secret on each replica), `maps:publish` and `PublishReleaseJob` take the release live on every box
(#99, `app/Data/remoteBox.ts`):

1. Every box prepares it: fetch, verify, load and canary, without switching. A replica does this in
   a `PrepareReleaseJob` on its `releases` queue, so its queue worker must be running; the primary
   asks for its progress every 15 seconds, for up to 3 hours.
2. Only when every box has prepared it, they switch one after another: the primary first, then each
   replica, each confirming that its API serves the release.
3. If a box cannot switch, the boxes already switched go back to the release they replaced, and the
   command fails naming each box's error. If a box cannot prepare it, no box switches.

A replica answers these requests only with the replica secret (`/api/internal/release/*`).
`maps:rollback` still goes back on the box it runs on only: run it on each box.

## Stop a build

```bash
aws ec2 describe-instances --region us-west-2 --filters Name=tag:ts-cloud:job,Values=index-build \
  Name=instance-state-name,Values=running --query 'Reservations[].Instances[].InstanceId'
aws ec2 terminate-instances --region us-west-2 --instance-ids <id>
```

The next reaper pass fails the build row ("the instance is gone") and mails ops. Start the next
build with a new release id, or delete the failed row first.

## When a build fails

What its countries had finished goes to `s3://mapshq-artifacts/jobs/unfinished/<release>/` for 30 days: the
build folder and the builder's database (`buddy maps:build:keep`, #457). Fix the cause, then go on from there:
`maps:build:remote --release <id> --overture <release> --commit <sha> --resume` rents a machine, puts them back and
goes through every country. A step keeps its output when that is current, and redoes it when newer code or other
input would make another. A release that was assembled is under `jobs/refused/` instead.

The mail and the build page carry the builder's error. The common causes so far, each fixed at the
source:

- a source changed its schema (USDOT NAD columns): the staging check names the missing column;
- an archive the tools cannot read (ZIP64 Deflate64): 7-Zip inflates it;
- a server that sends a page instead of the file, with status 200 (two Census county files): the
  downloader checks for a zip and takes the vintage before for that county;
- a server that has had too many requests (429 from the Census Bureau): the downloader waits as long
  as it is told to, and asks only for files we have no copy of (#437);
- data the release format rejects (an empty street name, a range without a span): the assembly
  check names the file, line, country and street.

Fix it, deploy, and start the build again with a new release id from the same data
(`maps:build:remote --release 2026-12-16.1 --overture 2026-12-16.0`), or with the same id once the
failed row is deleted.
