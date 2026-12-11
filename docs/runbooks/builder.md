# Runbook: build an index release on the builder machine (#38)

A full index build needs a machine of its own: about 64 GB of memory, 16 vCPUs and fast local
disk for DuckDB's spill. The serving host never builds. Each build rents one EC2 machine
(`config/cloud.ts`, `jobMachines['index-build']`, which runs `scripts/index-build.sh`), builds,
gates and uploads the release to `s3://mapshq-artifacts/releases/`, then shuts itself down.

## Start a build

On the production host, from the API release directory (it has the keys and knows the commit it
runs):

```bash
R=$(readlink -f /var/www/mapshq-api/current)
sudo systemd-run --quiet --wait --pipe --collect -p WorkingDirectory=$R -p EnvironmentFile=$R/.env \
  -p Environment=PATH=/usr/local/bin:/usr/bin:/bin $R/buddy maps:build:remote --release 2026-11-18.0
```

- `--countries FR,DE` builds some countries only (a trial; its gate compares only those).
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

The admin builds page shows the build row: `staging` while the machine works, then the outcome.
A full build of all launch countries takes about three hours (the US alone about an hour).

## When it ends

`ReapBuilderJob` runs every ten minutes on the host. For each run that is over it:

- terminates the machine: finished, silent for `silenceMinutes` (90), or older than `maxAgeHours` (24);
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

## Stop a build

```bash
aws ec2 describe-instances --region us-west-2 --filters Name=tag:ts-cloud:job,Values=index-build \
  Name=instance-state-name,Values=running --query 'Reservations[].Instances[].InstanceId'
aws ec2 terminate-instances --region us-west-2 --instance-ids <id>
```

The next reaper pass fails the build row ("the instance is gone") and mails ops. Start the next
build with a new release id, or delete the failed row first.

## When a build fails

The mail and the build page carry the builder's error. The common causes so far, each fixed at the
source:

- a source changed its schema (USDOT NAD columns): the staging check names the missing column;
- an archive the tools cannot read (ZIP64 Deflate64): 7-Zip inflates it;
- data the release format rejects (an empty street name, a range without a span): the assembly
  check names the file, line, country and street.

Fix it, deploy, and start the build again with the same release id once the failed row is deleted.
