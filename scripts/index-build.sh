#!/usr/bin/env bash
# The index build on a rented builder machine (#38).
#
# ts-cloud's job runner (`jobMachines['index-build']` in config/cloud.ts) runs
# this as root on a fresh Ubuntu machine, with the job's environment loaded:
#
#   $WORKDIR             the instance-store drives, striped (scratch space)
#   $JOB_ARTIFACT_DIR    uploaded to <bucket>/jobs/index-build/<run>/ on success
#   $JOB_BUCKET, $JOB_S3_REGION, $JOB_ACCESS_KEY_ID, $JOB_SECRET_ACCESS_KEY
#                        the artifacts bucket and the writer limited to it
#   MAPS_BUILDER_COMMIT  the commit to build (default: main)
#   MAPS_BUILD_RELEASE, MAPS_BUILD_COUNTRIES, MAPS_BUILD_UPLOAD
#                        `maps:build`'s --release, --countries and --no-upload
#   MAPS_BUILD_RESUME    true to go on from what a failed build of the release left (#457)
#   MAPS_BUILD_WORKERS   countries built at once (default: 3)
#
# It checks the app out, installs its toolchain the way ./buddy does (pantry,
# then bun), builds on a SQLite database of its own, and runs `maps:build`,
# which gates the release and, when it passes, uploads it to
# <bucket>/releases/<id>/ and moves latest.json. Taking it live on the serving
# host stays a separate step: `buddy maps:publish --release <id>`.
set -euo pipefail

export HOME=/root
export DEBIAN_FRONTEND=noninteractive
work="${WORKDIR:-/mnt/work}"
app="$work/mapshq"

step() { echo "[index-build] $*"; }

step "system packages"
apt-get update -qq
apt-get install -y -qq git ca-certificates curl unzip zstd >/dev/null

step "checkout ${MAPS_BUILDER_COMMIT:-main}"
rm -rf "$app"
git clone --quiet https://github.com/hqorgs/mapshq.git "$app"
cd "$app"
if [ -n "${MAPS_BUILDER_COMMIT:-}" ]; then
  git checkout --quiet "$MAPS_BUILDER_COMMIT"
fi
MAPS_BUILDER_COMMIT="$(git rev-parse HEAD)"
export MAPS_BUILDER_COMMIT
# The launcher sent the script of the release it runs itself; a commit is built
# by its own, which starts over from here on a copy outside the checkout.
if [ -z "${MAPS_BUILD_OWN_SCRIPT:-}" ]; then
  export MAPS_BUILD_OWN_SCRIPT=1
  cp scripts/index-build.sh "$work/index-build-of-commit.sh"
  cd "$work"
  exec bash "$work/index-build-of-commit.sh"
fi
step "building at $MAPS_BUILDER_COMMIT"

step "toolchain (pantry, then bun)"
storage/framework/scripts/pantry-install
export PATH="$HOME/.local/bin:$app/pantry/.bin:$PATH"
# Verbose: this log is all a failed run leaves behind.
pantry install --verbose
bun install --frozen-lockfile

step "search engine (typesense)"
# The gate loads the release into the production engine (docs/data/releases.md)
# and asks it the golden and coverage queries: tens of thousands of searches
# over the whole index. The in-memory reference engine scans every document per
# query and would take days, so the builder runs the project's own Typesense on
# a private data directory, with production's flags, stopped when the run ends.
ts_dir="$work/typesense"
ts_key="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
rm -rf "$ts_dir" && mkdir -p "$ts_dir"
mapfile -t ts_flags < <(bun scripts/typesense-flags.ts)
[ "${#ts_flags[@]}" -gt 0 ] || { echo "[index-build] no Typesense flags from config/cloud.ts"; exit 1; }
typesense-server "${ts_flags[@]}" --data-dir="$ts_dir" --api-key="$ts_key" --api-address=127.0.0.1 --api-port=8108 --peering-port=8107 --enable-cors=false >"$work/typesense.log" 2>&1 &
ts_pid=$!
trap 'kill "$ts_pid" 2>/dev/null || true' EXIT
for _ in $(seq 1 120); do
  curl -fsS http://127.0.0.1:8108/health >/dev/null 2>&1 && break
  if ! kill -0 "$ts_pid" 2>/dev/null; then tail -20 "$work/typesense.log"; echo "[index-build] typesense-server exited"; exit 1; fi
  sleep 1
done
curl -fsS http://127.0.0.1:8108/health >/dev/null || { tail -20 "$work/typesense.log"; echo "[index-build] typesense-server did not become healthy"; exit 1; }
step "typesense $(typesense-server --version 2>/dev/null | head -1) on 127.0.0.1:8108"

step "environment"
mkdir -p "$work/builds" "$work/releases" "$work/tmp"
# Countries are built side by side (#369), the longest first: the United States
# take one worker for the whole build while the others work through the rest.
workers="${MAPS_BUILD_WORKERS:-3}"
# DuckDB's limits from this machine, not the small-host defaults, shared between
# the workers: two thirds of RAM (at most 40% for one; Bun and the search engine
# have the rest) and 80% of the work disk's free space for spills. Of the threads,
# which each need memory of their own (about 1.5 GB for the United States), a
# worker gets twice its share: often the others wait on their Bun process.
mem_gb=$(awk -v n="$workers" '/MemTotal/ { s = 0.66 / n; printf "%d", $2 * (s < 0.4 ? s : 0.4) / 1048576 }' /proc/meminfo)
spill_gb=$(df -Pk "$work" | awk -v n="$workers" 'NR == 2 { s = 0.8 / n; printf "%d", $4 * (s < 0.4 ? s : 0.4) / 1048576 }')
cpus=$(nproc)
threads=$(( workers > 2 ? 2 * cpus / workers : cpus ))
echo "[index-build] ${workers} workers; DuckDB each: ${mem_gb}GB memory, ${spill_gb}GB spill, ${threads} threads"
cat > .env <<EOF
MAPS_DUCKDB_MEMORY_LIMIT=${mem_gb}GB
MAPS_DUCKDB_MAX_TEMP=${spill_gb}GB
MAPS_DUCKDB_THREADS=$threads
APP_ENV=local
APP_URL=http://localhost
QUEUE_DRIVER=database
DB_CONNECTION=sqlite
DB_DATABASE_PATH=$work/builder.sqlite
TMPDIR=$work/tmp
MAPS_BUILD_DIR=$work/builds
MAPS_ARTIFACTS_PATH=$work/releases
MAPS_ARTIFACTS_BUCKET=$JOB_BUCKET
MAPS_ARTIFACTS_REGION=$JOB_S3_REGION
MAPS_ARTIFACTS_PREFIX=releases
MAPS_BUILDER_COMMIT=$MAPS_BUILDER_COMMIT
AWS_REGION=$JOB_S3_REGION
MAPS_ENGINE=typesense
TYPESENSE_HOST=127.0.0.1
TYPESENSE_PORT=8108
TYPESENSE_PROTOCOL=http
TYPESENSE_API_KEY=$ts_key
# The gate judges whether answers are right, not how fast they come (latency
# is the B2 benchmark's and the SLOs'): the serving host's 100 ms fail-fast
# would abort a whole build on one slow typo query against a fresh index.
MAPS_TYPESENSE_TIMEOUT_MS=10000
${MAPS_BUILD_OVERTURE:+MAPS_OVERTURE_RELEASE=$MAPS_BUILD_OVERTURE}
${MAPS_BUILDER_HOURLY_COST:+MAPS_BUILDER_HOURLY_COST=$MAPS_BUILDER_HOURLY_COST}
EOF
# The writer key reaches the app through the environment, never a file.
export AWS_ACCESS_KEY_ID="$JOB_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$JOB_SECRET_ACCESS_KEY"
export TMPDIR="$work/tmp"
./buddy key:generate

if [ "${MAPS_BUILD_RESUME:-}" = "true" ]; then
  step "what the failed build of $MAPS_BUILD_RELEASE had finished"
  ./buddy maps:build:keep --restore --release "$MAPS_BUILD_RELEASE" --database "$work/builder.sqlite"
fi

step "database"
./buddy migrate
./buddy seed --only-seeders DataSourceSeeder --skip-models

args=()
[ "${MAPS_BUILD_RESUME:-}" = "true" ] && args+=(--resume --recheck)
[ -n "${MAPS_BUILD_RELEASE:-}" ] && args+=(--release "$MAPS_BUILD_RELEASE")
[ -n "${MAPS_BUILD_COUNTRIES:-}" ] && args+=(--countries "$MAPS_BUILD_COUNTRIES")
[ "${MAPS_BUILD_UPLOAD:-true}" = "false" ] && args+=(--no-upload)

step "maps:build ${args[*]:-}"
status=0
./buddy maps:build "${args[@]}" || status=$?
if [ "$status" = 0 ]; then
  # Each worker ends once no country is left and none waits for its second try;
  # the last one also assembles the release and gates it.
  # A country's store is written in one go that can block its worker past the usual
  # lease, and a worker that died is noticed by its process, so the lease is long.
  export STACKS_QUEUE_RESERVATION_TTL_SEC=28800
  pids=()
  for n in $(seq 1 "$workers"); do
    ./buddy queue:work --queue=builds --concurrency=1 --stop-when-empty &
    pids+=($!)
    sleep 2
  done
  for pid in "${pids[@]}"; do wait "$pid" || status=$?; done
  # The build is done when it says so, not when its workers have ended.
  bun -e '
    const { Database } = require("bun:sqlite")
    const row = new Database(process.argv[1], { readonly: true }).query("SELECT status FROM index_builds ORDER BY id DESC LIMIT 1").get()
    if (!["gating", "uploaded", "published"].includes(row?.status)) { console.log(`[index-build] the build stopped at ${row?.status}`); process.exit(1) }
  ' "$work/builder.sqlite" || status=1
fi

# How much a build holds, which nobody can look up once the machine is gone (#457).
step "size of the build's parts, in GB"
du -BG -d 2 "$work/builds" 2>/dev/null | sort -rn | head -40 || true

# Hours of finished countries, when a later step failed.
if [ "$status" -ne 0 ]; then
  step "keep what is finished"
  ./buddy maps:build:keep ${MAPS_BUILD_RELEASE:+--release "$MAPS_BUILD_RELEASE"} --database "$work/builder.sqlite" || true
fi

# The build's report and gate verdict go with the run, pass or fail.
bun -e '
  const { Database } = require("bun:sqlite")
  const db = new Database(process.argv[1], { readonly: true })
  const rows = db.query("SELECT id, release, status, error, gate, report, steps FROM index_builds ORDER BY id").all()
  await Bun.write(process.argv[2] + "/builds.json", JSON.stringify(rows, null, 2))
  for (const row of rows) console.log(`[index-build] build ${row.id} ${row.release}: ${row.status}${row.error ? ` (${String(row.error).slice(0, 300)})` : ""}`)
' "$work/builder.sqlite" "$JOB_ARTIFACT_DIR" || true

# Each release's gate reports go with the run, pass or fail: the job runner
# uploads $JOB_ARTIFACT_DIR either way (ts-cloud 0.16.181), and gate.json holds
# every miss, where gate.md lists the first few. The summary also goes in the log.
for report in "$work"/releases/*/gate.md; do
  [ -f "$report" ] || continue
  dir=$(dirname "$report"); release=$(basename "$dir")
  mkdir -p "$JOB_ARTIFACT_DIR/gate/$release"
  for file in gate.json gate.md coverage.json; do
    [ -f "$dir/$file" ] && cp "$dir/$file" "$JOB_ARTIFACT_DIR/gate/$release/$file"
  done
  echo "[index-build] ${report#"$work"/releases/}:"
  cat "$report"
done

exit "$status"
