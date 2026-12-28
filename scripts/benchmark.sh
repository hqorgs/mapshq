#!/usr/bin/env bash
# Benchmarks B2 (#6) and B4 (#7), and a refresh under load (#41), on a rented
# machine of the type to measure.
#
# ts-cloud's job runner (`jobMachines.benchmark` in config/cloud.ts) runs this
# as root on a fresh Ubuntu machine and uploads $JOB_ARTIFACT_DIR to
# <bucket>/jobs/benchmark/<run>/ when it ends:
#
#   MAPS_BENCH_RUN       latency (B2: every load, state and query form),
#                        latency-sqlite (the same on the engine of #224),
#                        latency-prefix (the same on the index on disk that
#                        answers in degraded mode, #3),
#                        answers (the gate's golden queries and coverage
#                        round trip on both engines, #224), answers-prefix
#                        (on the index on disk alone),
#                        recall (real addresses found, by country, #319),
#                        refresh-sharded or refresh-whole (B4: ten cycles),
#                        swap (#41: publish, roll back and lose the engine
#                        while requests keep arriving)
#   MAPS_BENCH_RELEASE   the published release to measure
#   MAPS_BENCH_FROM      swap only: the release it replaces
#   MAPS_BENCH_REFUSED   1 for trial builds, which the gate refused
#   MAPS_BENCH_OVERTURE  recall only: the Overture release the addresses are
#                        drawn from; the same one makes two runs comparable
#   MAPS_BUILDER_COMMIT  the commit to measure with (default: main)
#
# A missed budget is a result, not a failure: the run fails only when a report
# is missing. Each report is written as it grows, so a run cut short still
# says what it measured.
set -euo pipefail

export HOME=/root
export DEBIAN_FRONTEND=noninteractive
app="$WORKDIR/mapshq"
release_dir="$WORKDIR/release"
releases_prefix=releases

step() { echo "[benchmark] $*"; }

: "${MAPS_BENCH_RELEASE:?the release to measure}"
case "${MAPS_BENCH_RUN:-}" in
  latency) kinds=streets,addr,addr_manifest ;;
  latency-sqlite) kinds=streets,addr,addr_manifest,tier1 ;;
  latency-prefix) kinds=streets,addr,addr_manifest,prefix ;;
  answers | answers-prefix | checks | recall) kinds= ;;
  refresh-sharded | refresh-whole) kinds=streets ;;
  # maps:publish fetches what it needs, as it does in production.
  swap)
    kinds= ; : "${MAPS_BENCH_FROM:?the release that serves first}"
    # Trial builds, which the gate refused: maps:publish fetches from where those are kept.
    [ -z "${MAPS_BENCH_REFUSED:-}" ] || releases_prefix=jobs/refused ;;
  *) echo "[benchmark] MAPS_BENCH_RUN is '${MAPS_BENCH_RUN:-}', not latency, latency-sqlite, latency-prefix, answers, answers-prefix, checks, recall, refresh-sharded, refresh-whole or swap"; exit 1 ;;
esac

token=$(curl -fsS -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 300' http://169.254.169.254/latest/api/token)
instance=$(curl -fsS -H "X-aws-ec2-metadata-token: $token" http://169.254.169.254/latest/meta-data/instance-type)
step "$MAPS_BENCH_RUN of $MAPS_BENCH_RELEASE on $instance"

step "system packages"
apt-get update -qq
apt-get install -y -qq git ca-certificates curl unzip zstd >/dev/null

step "checkout ${MAPS_BUILDER_COMMIT:-main}"
git clone --quiet https://github.com/hqorgs/mapshq.git "$app"
cd "$app"
if [ -n "${MAPS_BUILDER_COMMIT:-}" ]; then
  git checkout --quiet "$MAPS_BUILDER_COMMIT"
fi

step "toolchain (pantry, then bun)"
storage/framework/scripts/pantry-install
export PATH="$HOME/.local/bin:$app/pantry/.bin:$PATH"
pantry install --verbose
bun install --frozen-lockfile

step "environment"
mkdir -p "$WORKDIR/tmp"
export TMPDIR="$WORKDIR/tmp"
cat > .env <<EOF
APP_ENV=local
APP_URL=http://localhost
QUEUE_DRIVER=sync
DB_CONNECTION=sqlite
DB_DATABASE_PATH=$WORKDIR/benchmark.sqlite
MAPS_ARTIFACTS_BUCKET=$JOB_BUCKET
MAPS_ARTIFACTS_REGION=$JOB_S3_REGION
MAPS_ARTIFACTS_PREFIX=$releases_prefix
AWS_REGION=$JOB_S3_REGION
EOF
# The bucket key reaches the app through the environment, never a file.
export AWS_ACCESS_KEY_ID="$JOB_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$JOB_SECRET_ACCESS_KEY"
./buddy key:generate
./buddy migrate

if [ -n "$kinds" ]; then
  step "release $MAPS_BENCH_RELEASE ($kinds)"
  ./buddy maps:fetch --release "$MAPS_BENCH_RELEASE" --dir "$release_dir" --kinds "$kinds"
fi

measure() { # report arguments...
  local out="$JOB_ARTIFACT_DIR/$1"
  shift
  step "buddy $*"
  ./buddy "$@" --out "$out" || true
  [ -s "$out" ] || { echo "[benchmark] no report at $out"; return 1; }
}

status=0
case "$MAPS_BENCH_RUN" in
  latency)
    # Cold cells restart the engine on the whole index each time, so they come last.
    # Five a second, warm, is what a query costs with nothing waiting before it.
    for state in warm importing cold; do
      rates=20,50,100
      [ "$state" = warm ] && rates=5,$rates
      measure "b2-$instance-$state.md" bench:latency --instance "$instance" --state "$state" --rps "$rates" --context none,proximity,countries,both --release "$release_dir" || status=1
    done
    ;;
  latency-sqlite)
    measure "b2-$instance-sqlite.md" bench:latency --engine sqlite --instance "$instance" --state warm,cold --rps 5,20,50,100 --context none,proximity,countries,both --release "$release_dir" || status=1
    ;;
  latency-prefix)
    measure "b2-$instance-prefix.md" bench:latency --engine sqlite-prefix --instance "$instance" --state warm,cold --rps 5,20,50,100 --context none,proximity,countries,both --release "$release_dir" || status=1
    ;;
  answers | answers-prefix)
    # The whole release: the gate's golden queries and coverage round trip, one engine after the other.
    # MAPS_BENCH_REFUSED=1 takes a trial build, which the gate refused.
    ./buddy maps:fetch --release "$MAPS_BENCH_RELEASE" --dir "$release_dir" ${MAPS_BENCH_REFUSED:+--refused}
    engines='typesense sqlite-prefix'
    [ "$MAPS_BENCH_RUN" = answers-prefix ] && engines=sqlite-prefix
    for engine in $engines; do
      step "answers on $engine"
      MAPS_TYPESENSE_TIMEOUT_MS=10000 bun scripts/bench-street-engines.ts --engine "$engine" --dir "$release_dir" --start-engine "$WORKDIR/engine-$engine" --out "$JOB_ARTIFACT_DIR/answers-$engine.json" || status=1
      rm -rf "$WORKDIR/engine-$engine"
    done
    ;;
  checks)
    # Under its own id, where the API looks for a release.
    ./buddy maps:fetch --release "$MAPS_BENCH_RELEASE" --dir "$WORKDIR/releases/$MAPS_BENCH_RELEASE" ${MAPS_BENCH_REFUSED:+--refused}
    MAPS_ARTIFACTS_PATH="$WORKDIR/releases" measure "checks.json" bench:checks --release "$MAPS_BENCH_RELEASE" || status=1
    ;;
  recall)
    # Addresses businesses give of themselves, which the release was not built from (#319).
    ./buddy maps:fetch --release "$MAPS_BENCH_RELEASE" --dir "$WORKDIR/releases/$MAPS_BENCH_RELEASE" ${MAPS_BENCH_REFUSED:+--refused}
    MAPS_ARTIFACTS_PATH="$WORKDIR/releases" measure "recall.json" bench:recall --release "$MAPS_BENCH_RELEASE" ${MAPS_BENCH_OVERTURE:+--overture "$MAPS_BENCH_OVERTURE"} || status=1
    ;;
  refresh-*)
    mode="${MAPS_BENCH_RUN#refresh-}"
    measure "b4-$instance-$mode.md" bench:refresh --mode "$mode" --shards 4 --cycles 10 --settle-sec 300 --release "$release_dir" || status=1
    ;;
  swap)
    MAPS_ARTIFACTS_PATH="$release_dir" measure "swap-$instance.md" bench:swap --from "$MAPS_BENCH_FROM" --to "$MAPS_BENCH_RELEASE" --rps 20 --steady 120 --instance "$instance" || status=1
    ;;
esac
exit "$status"
