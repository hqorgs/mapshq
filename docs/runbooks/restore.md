# Backups and restore (#95)

MapsHQ runs as a tenant on the shared HQ host `hq-production-app` (`i-06d547dac57cbc51e`,
`ubuntu@184.197.11.148`, us-east-1). Its own state is one Postgres database, `mapshq`; everything
else it serves is rebuilt from the artifacts bucket.

## What is backed up

| Data | How | Where | Kept |
|---|---|---|---|
| Postgres `mapshq` (accounts, keys, billing, usage) | `buddy db:backup` daily at 02:30 UTC, encrypted on the host with `DB_BACKUP_KEY` | `s3://mapshq-backups/postgres/daily/` | 14 dumps; the bucket expires them after 15 days |
| Postgres `mapshq`, weekly | `buddy db:backup --destination …/weekly` Sundays at 02:45 UTC | `s3://mapshq-backups/postgres/weekly/` | 8 weeks: Standard-IA after 30 days, expired after 57 |
| Pre-migration dump | every `buddy deploy` that migrates | `postgres/daily/`, beside the daily dumps | as the daily ones |
| Restore-test receipts | `buddy db:restore-test` daily at 03:00 UTC | the host's backups directory and `postgres/daily/receipts/` | as the daily dumps |

The bucket (`config/cloud.ts` `infrastructure.storage.backups`) is private, SSE-S3 encrypted,
versioned (an overwritten or deleted dump survives 7 days), refuses requests without TLS, and only
the `mapshq-box` identity may write under `postgres/`. A dump is also encrypted before it leaves the
host, so the bucket alone cannot read it. **Without `DB_BACKUP_KEY` no dump can be restored:** it is
in `.env.production` (encrypted, in git), and the key that decrypts that file must be kept outside
the host and the bucket.

Not backed up by MapsHQ, and why:

- **Typesense** (`/data/typesense`) and the **Tier 2 files** under `/data/maps`: rebuilt from the
  current release in `s3://mapshq-artifacts/releases/` with `buddy maps:publish` (#39, #41).
- **Redis**: counters and cache; it starts empty.
- **The host's volumes and the HQ host's own Typesense archive**: the host owner's. HQ snapshots
  the host's volumes daily with DLM (`Daily EBS snapshots for hq-production-app 7d retention`) and
  archives `/data/typesense` nightly to `hq-production-backups-703490717390`. They speed up a
  restore of the whole host; MapsHQ does not depend on them.

## Checks and alerts

- `buddy db:restore-test --from s3://mapshq-backups/postgres/daily/latest` runs every day at
  03:00 UTC: it fetches the newest dump, checks its checksum, decrypts it, restores it into the
  scratch database `mapshq_restore_test`, compares every table's row count with the counts recorded
  when the dump was taken, drops the scratch database and writes a receipt.
- `GET /api/health/backup` (StatusHQ) answers 200 only when the newest receipt passed, ran within
  26 hours, and tested a dump taken within 26 hours (`app/Support/backups.ts`).
- A backup or restore test that fails alerts at once, by mail and in BugHQ
  (`app/Ops/alerts.ts`, [alerts.md](alerts.md)).

### When a backup or restore test fails

1. Read the alert's output tail, then on the host:
   `ssh ubuntu@184.197.11.148 'cd /var/www/mapshq-main/current && sudo ./buddy db:backups'`
   and the newest receipt in `/var/www/mapshq-shared/backups/receipts/`.
2. Run the failed command again by hand from that directory, `sudo ./buddy db:backup` or
   `sudo ./buddy db:restore-test --from s3://mapshq-backups/postgres/daily/latest`, and read its
   error. The usual causes: the bucket refused the key (an identity change, see DEPLOY.md
   "AWS account"), `DB_BACKUP_KEY` missing from the host's `.env`, or the disk is full.
3. `/api/health/backup` turns green with the next passing restore test.

## Restoring

### The database only (a bad migration, deleted rows)

On the host, from `/var/www/mapshq-main/current`:

```bash
sudo ./buddy db:backups                                                        # the dumps on the host
sudo ./buddy db:restore --from s3://mapshq-backups/postgres/daily/latest       # or a named dump
```

`db:restore` checks the dump against its manifest and decrypts it with `DB_BACKUP_KEY`, then
replaces the database in one transaction: it drops what the `mapshq` role owns and reads the dump,
and if anything fails the database is left as it was. Stop everything that writes to it first, and
start the same services after:

```bash
units=$(systemctl list-units --plain --no-legend --state=active --type=service 'mapshq-*' | awk '{print $1}')
sudo systemctl stop $units
sudo ./buddy db:restore --from s3://mapshq-backups/postgres/daily/latest --force
sudo systemctl start $units
```

`units` names each one (the web and API units carry the release, `mapshq-main@<release>`): a
`systemctl start 'mapshq-main@*'` pattern only matches units that are still loaded, so after a
stop it can start nothing.

### The whole host

When the HQ host is lost and its owner restores it at the same address from its snapshots, MapsHQ
comes back with it; run `/api/health/ready`, `/api/health/data` and `/api/health/backup` and stop
there. Otherwise MapsHQ moves to a host of its own:

1. **Launch a host.** Ubuntu 24.04 on arm64, 2 vCPU and 8 GiB at least (`m7g.large`), 60 GB
   disk, in us-east-1, tagged `Project=mapshq`, with a security group that admits SSH from the
   operator and 80/443 from anywhere, and the operator's key (or the public half of
   `DEPLOY_SSH_KEY`) for `ubuntu`:

   ```bash
   aws ec2 run-instances --region us-east-1 --instance-type m7g.large \
     --image-id resolve:ssm:/aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id \
     --key-name <key> --security-group-ids <group> \
     --block-device-mappings 'DeviceName=/dev/sda1,Ebs={VolumeSize=60,VolumeType=gp3,Encrypted=true}' \
     --tag-specifications 'ResourceType=instance,Tags=[{Key=Project,Value=mapshq},{Key=Name,Value=mapshq-restore}]'
   ```

2. **Deploy to it without taking traffic.** From a checkout of `main` with the production keys:

   ```bash
   MAPS_RESTORE_HOST=<address> ./buddy deploy --prod --yes --hold-dns
   ```

   The deploy bootstraps the host, installs Postgres, Redis and Typesense with MapsHQ's settings
   (`config/cloud.ts` `RESTORE_HOST_SERVICES`), creates the `mapshq` role and database, ships the
   release and starts every service. `--hold-dns` leaves DNS, Cloudflare and the alarms on the old
   host.

3. **Restore Postgres.** On the new host, from `/var/www/mapshq-main/current`:

   ```bash
   units=$(systemctl list-units --plain --no-legend --state=active --type=service 'mapshq-*' | awk '{print $1}')
   sudo systemctl stop $units
   sudo ./buddy db:restore --from s3://mapshq-backups/postgres/daily/latest --force
   sudo systemctl start $units
   ```

   The deploy has already migrated the new database; `db:restore` replaces it.

4. **Bring the search index back.** Publish the release that was live: the one
   `/data/maps/current.json` named on the old host if you can still read it, else the one
   `s3://mapshq-artifacts/releases/latest.json` names (`aws s3 cp s3://mapshq-artifacts/releases/latest.json -`).
   `sudo ./buddy maps:publish --release <id>` fetches it from the bucket, checks every file,
   imports it into Typesense and points `/data/maps/current.json` at it (#41).

   Do step 3 first. The release misses some of the queries pinned since it was built, and what lets
   it in all the same is the restored database's record that it was live before. Without that
   record the import runs to its end, is refused (`failed the canary, nothing was switched`) and is
   dropped again.

   A restore host serves one release. Its Typesense is capped for an 8 GiB box (MemoryMax 3800M,
   `RESTORE_HOST_SERVICES` in `config/cloud.ts`), while a full release takes about 3.1 GB. Publishing
   a second release there imports it next to the live one, needs about twice that, and would hit
   the cap and take search down. Typesense cannot see the cap, so nothing stops it. Before
   publishing a new release on a restore host, move it to a larger instance and raise
   `memoryHigh`/`memoryMax` there (the HQ host has 7500M/8500M), then deploy.

5. **Check it, then cut over.** On the host, test the dump you restored, so this host has a
   receipt of its own (`/api/health/backup` reads the receipts on the host, and the nightly test
   is up to a day away), then check readiness and the data:

   ```bash
   sudo ./buddy db:restore-test --from s3://mapshq-backups/postgres/daily/latest
   curl -fsS http://127.0.0.1:3008/api/health/backup
   curl -fsS http://127.0.0.1:3008/api/health/ready
   curl -fsS http://127.0.0.1:3008/api/health/data
   ```

   Then deploy again without `--hold-dns`, which points the Cloudflare records at the new host and
   moves the alarms to its instance:

   ```bash
   MAPS_RESTORE_HOST=<address> ./buddy deploy --prod --yes
   ```

   Commit `MAPS_RESTORE_HOST` (or make the address the default in `config/cloud.ts`) so the next
   deploy does not move MapsHQ back.

## Restore drill

The drill follows "The whole host" on a scratch instance, reading only this page, and stops before
the cutover (step 5's second deploy), which would move production traffic. It runs with a drill
environment file that has the app's own secrets and none of its outside credentials (AWS,
Cloudflare), so the drill copy cannot launch or reap builders, publish keys to the edge, or mail
customers; the restore in step 3 gets the box key for that one command.

Last run 2026-12-12 on `i-0af3918447fb4efe7` (m7g.large) from `main` at `af22c53`, restoring
`2026-12-12T19-37-30-561.postgres.sql.gz.enc` (#95):

| Step | Measured |
|---|---|
| 1. Launch a host | 21 s, launch to SSH (20:38:46–20:39:07Z) |
| 2. Deploy with `--hold-dns` | 2 min 39 s, bootstrap, Postgres, Redis, Typesense and every service (20:39:11–20:41:50Z) |
| 3. Restore Postgres | 2 s with the services stopped (20:42:02–20:42:04Z): the dump verified against its manifest, then replaced the migrated database in one transaction; all 6 services back |
| 4. Search index | Not possible then: no release had been published to the bucket. Measured on 2026-12-25, below |
| 5. Check | 3 s restore test (109 tables, 1524 rows as recorded) and `/api/health/backup` 200 `fresh`. Every table matched the dump but `queue_workers` (+2, the restarted workers). `/api/health/ready` 503 only for search and address data, which step 4 brings back |
| Total | 4 min 21 s from launch to a restored, checked database, without the cutover |

Steps 2 and 4 again on 2026-12-25, on `i-0125420eb0ec39539` (r7g.xlarge, 4 vCPUs and 32 GiB, Typesense
with the HQ host's memory limits), with release `2026-12-13.2` (#111):

| Step | Measured |
|---|---|
| 2. Deploy with `--hold-dns` | 1 min 34 s |
| 4. Search index | About 40 min: 10 min to fetch the release's 18 GB from the bucket, 30 min to import 15.5 million documents, 30 s for the canary, 0.4 s to switch |

So a lost host means about 45 minutes without search on a machine that size. A `m7g.large` has half the
CPUs, so allow more there. The API answers from the fetched release's index on disk only once
the pointer names it, which is the last step.

Step 1 and 2 once more the same day on a new, empty machine, `i-01b268ade2f9ff790` (m7g.large), from
`c7930f6` with released packages only: 23 s from launch to SSH, then 2 min 53 s for the deploy. Every
service ran, the gateway included, and the site answered. `/api/health/ready` named only the search
engine, address store and release, which step 4 brings back. Both machines were removed afterwards.

That drill found that a new host could not compile the gateway (ts-cloud 0.17.10), that the import
refused empty files with the newest Bun, and that step 4 is refused at the end when step 3 was
skipped.

What the first drill fixed on the way: the Postgres tools were not on the PATH that `sudo` and the
app's units use on a box whose Postgres came from Pantry (ts-cloud 0.16.182 and 0.16.183);
`db:restore` could not replace a database that already had a schema (Stacks 0.75.832); and step 3's
`systemctl start 'mapshq-main@*'` started nothing after the stop and missed two services.

The drill also forced the restore test to fail on the HQ host, through the scheduler's own task,
by making the newest offsite dump a truncated copy: the task alerted (email, Discord, BugHQ), wrote
a failed receipt, and `/api/health/backup` answered 503 `failed` until the dump was removed and the
next test passed (Stacks 0.75.830 made it record the failure; before, health stayed green).
