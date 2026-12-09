# Disaster Recovery & Production Box Restore Runbook (#95)

This runbook restores MapsHQ from scratch onto a fresh host after loss of the
serving instance or data volume. Every step is designed to be followed verbatim
with no tribal knowledge.

## 1. Backup Classification

### Backed up (stateful — cannot be rebuilt)
- **PostgreSQL (`mapshq`)**: daily encrypted `pg_dump` to the private backups S3 bucket (`daily` retained 14 days, `weekly` retained 8 weeks; transitioned to colder storage after 30 days).
- **Typesense data directory (`/data/typesense`)**: scheduled encrypted snapshot to the backups bucket so recovery does not have to wait for a full index re-import.
- **Data EBS volume (`/data`)**: scheduled EBS snapshots with short retention.

### Not backed up (rebuildable from immutable build artifacts)
- **Tier 2 SQLite shards (`addr-*.sqlite`)** and **Tier 1 `streets-*.jsonl.zst` files**: stored in the immutable artifacts bucket (`releases/<build-id>/`, #39) and pulled directly during restore.
- **Redis**: ephemeral rate-limit counters and cache; starts empty cleanly.

## 2. Automated Verification & Freshness Monitoring

- `VerifyBackupJob` (`app/Jobs/VerifyBackupJob.ts`) runs daily at `06:00 UTC` via `app/Scheduler.ts`. It restores the latest dump into a throwaway database, asserts non-zero row counts across core tables (`users`, `teams`, `projects`, `api_keys`), writes status to `storage/framework/runtime/backup-check.json`, and reports any failure loudly to BugHQ.
- StatusHQ polls `GET /api/health/backup` (expects HTTP `200`; returns `503` if missing, failed, or older than 26 hours).

## 3. Full Restore Procedure (Fresh Host)

### Step 1 — Provision the fresh box
```bash
# From a clean checkout of main with DOTENV_PRIVATE_KEY_PRODUCTION set:
./buddy deploy --prod --yes
```
Confirm the host boots, attaches `/data`, and starts PostgreSQL, Redis, Typesense, and `rpx`.

### Step 2 — Restore PostgreSQL
```bash
# Download and decrypt the latest verified dump from the backups bucket:
aws s3 cp "s3://${MAPS_BACKUPS_BUCKET}/postgres/latest.sql.gz.enc" /tmp/latest.sql.gz.enc
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_ENCRYPTION_KEY \
  -in /tmp/latest.sql.gz.enc | gunzip > /tmp/latest.sql

# Stop application writes while restoring:
sudo systemctl stop mapshq-main mapshq-api mapshq-queue
sudo -u postgres dropdb --if-exists mapshq
sudo -u postgres createdb -O mapshq mapshq
sudo -u postgres psql -v ON_ERROR_STOP=1 -d mapshq -f /tmp/latest.sql
rm -f /tmp/latest.sql /tmp/latest.sql.gz.enc
```

### Step 3 — Pull the live release artifacts & restore Typesense
```bash
# Option A (fastest): restore latest Typesense snapshot from backups bucket
aws s3 cp "s3://${MAPS_BACKUPS_BUCKET}/typesense/latest.tar.gz.enc" /tmp/ts.tar.gz.enc
sudo systemctl stop typesense-server
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_ENCRYPTION_KEY \
  -in /tmp/ts.tar.gz.enc | sudo tar -xz -C /data/typesense
rm -f /tmp/ts.tar.gz.enc
sudo systemctl start typesense-server

# Pull Tier 2 shards + release pointer from the immutable artifacts bucket:
./buddy maps:publish --from-latest --no-import
```
*(Option B if no Typesense snapshot is available: run `./buddy maps:publish --from-latest` to re-import Tier 1 from `streets-*.jsonl.zst` in the artifacts bucket.)*

### Step 4 — Start services & verify readiness
```bash
sudo systemctl start mapshq-main mapshq-api mapshq-queue
curl -fsS http://127.0.0.1:3008/api/health/ready
curl -fsS http://127.0.0.1:3008/api/health/data
curl -fsS http://127.0.0.1:3008/api/health/backup
```

### Step 5 — Switch Cloudflare traffic
Update the origin IP in `config/cloud.ts` (or re-run `./buddy deploy --prod --yes` to reconcile DNS/Cloudflare) and verify live traffic returns `200` on `https://api.mapshq.org/v1/suggest` and `https://mapshq.org/`.

## 4. Timed Restore Drill Log

Record actual timings from the scratch-instance drill here (quoted as the RTO figure in `docs/operations/slo.md` / #111):

| Step | Target | Measured (scratch drill) |
|---|---|---|
| 1. Provision fresh host (`buddy deploy`) | < 10 min | *pending scratch drill (#223)* |
| 2. Restore PostgreSQL dump | < 5 min | *pending scratch drill (#223)* |
| 3. Restore Typesense + pull Tier 2 artifacts | < 10 min | *pending scratch drill (#223)* |
| 4. Readiness & golden verification | < 2 min | *pending scratch drill (#223)* |
| 5. DNS / Cloudflare cutover | < 2 min | *pending scratch drill (#223)* |
| **Total RTO** | **< 30 min** | *pending scratch drill (#223)* |
