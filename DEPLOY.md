# Deploying MapsHQ

MapsHQ runs as a tenant of **the shared HQ host**, deployed by `buddy deploy` through ts-cloud,
using that host's Typesense, Postgres and Redis. `mapshq.org` is
registered at Porkbun and its DNS is served by Cloudflare. Live since 2026-12-06.

Map tiles are **not** deployed from here: they stay in the existing R2 bucket behind the tiles
Worker declared in stacksjs/wildloop, which also answers on `tiles.mapshq.org`.

> Status: deployed (#89, #91, #94). The sections still marked "to be written" are
> filled in by the issue named in them.

## Topology

`config/cloud.ts` is the whole description:

- MapsHQ is a tenant of the shared HQ host (`cloud: { provider: 'ssh', attachTo: 'hq' }`,
  `ubuntu@184.197.11.148`), alongside the other HQ apps. It moved there from its own AWS box on
  2026-12-07; that box no longer exists.
- The shared host owns the disks, PostgreSQL 16, Redis and Typesense 30.2. MapsHQ declares none of
  them and gets its own database and its own installs under `/var/www/mapshq-main` and
  `/var/www/mapshq-api`.
- Three sites behind the host's rpx gateway: `main` (mapshq.org, with the scheduler and one queue
  worker), `api` (api.mapshq.org) and a redirect from `www`.
- Commands reach the host over SSH as `ubuntu`, with the `mapshq-deploy@github-actions` key. Its
  public half is in the host's `authorized_keys`; its private half is `DEPLOY_SSH_KEY`, encrypted
  in `.env.production`.

`./buddy deploy --prod --plan` prints what a deploy would provision and changes nothing.

## Public API paths

The `api` site runs the Stacks API server on port 3008 and serves every route file from the root,
with the prefix its key in `app/Routes.ts` gives it: `routes/v1.ts` answers under `/v1`,
`routes/api.ts` (dashboard and account routes) under `/api`. Once `api.mapshq.org` points at that
site (#89, #93), a route reaches customers at the same path, so `route.get('/suggest', ...)` in
`routes/v1.ts` is `https://api.mapshq.org/v1/suggest`, the path ADR 0004 promises. Locally it is
`http://localhost:3008/v1/suggest`.

## DNS and Cloudflare

The zone is served by Cloudflare and the domain stays registered at Porkbun (`infrastructure.dns`
in `config/cloud.ts`). The first deploy created the zone and repointed the nameservers
(needs ts-cloud 0.16.162 or later: older versions refused because Porkbun's parking records cannot be
copied). Certificates are issued by Let's Encrypt on the box once the registry publishes the new
nameservers, so the very first deploy needed one re-run.

`mapshq.org`, `www`, `api` and `dashboard` go through the Cloudflare proxy (`compute.proxy.cdn` in
`config/cloud.ts`, #93), with Full (strict) TLS to the box's Let's Encrypt certificates.

- **Origin lockdown.** The edge adds `X-Origin-Verify` with the value of `CDN_ORIGIN_SECRET` to
  every request it forwards, and rpx refuses a request for these hosts without it. Nobody reaches the
  box by its address. Port 80 stays open to the world for certificate challenges, so there is no
  firewall allowlist of Cloudflare ranges beside it.
- **Cache.** Files with an asset extension are held at the edge for 30 days and purged by every
  deploy; browsers keep them for a day. HTML is never held: every page carries a per-visitor CSRF
  cookie and token. `/api`, `/v1`, `/hq`, `/dashboard`, `/admin` and the sign-in routes bypass the
  cache outright. `/v1/suggest` gets its own edge policy in #62.
- **Client address.** The router believes `CF-Connecting-IP` when the hop that delivered the
  request is a Cloudflare address, so throttling and logs see the caller and not the edge. Nothing
  is configured for it; `trustedProxies` in `config/security.ts` stays unset.

### Rotating the origin secret

```bash
openssl rand -hex 32 | tr -d '\n' | ./buddy env:set CDN_ORIGIN_SECRET --stdin --file .env.production
```

Commit `.env.production` and push. The deploy reloads rpx with the new value and then rewrites the
edge rule, so for the seconds in between the edge still sends the old value and requests are
refused with 403. ts-cloud holds one value at a time; accepting the previous one during the change
is stacksjs/ts-cloud#273. Confirm afterwards with the two requests under "Checking the edge".

### Checking the edge

```bash
# Straight to the host: no answer (000). Port 443 there does not accept the public internet.
curl -sk -m 8 -o /dev/null -w '%{http_code}\n' --resolve mapshq.org:443:184.197.11.148 https://mapshq.org/
# Through Cloudflare: 200, and an asset is a HIT on the second request.
curl -sI https://mapshq.org/ | grep -i '^server'
curl -sI https://mapshq.org/favicon.svg | grep -i cf-cache-status
```

### Vector tiles (`tiles.mapshq.org`, #92)

Map tiles are never copied or hosted inside MapsHQ. `tiles.mapshq.org` is served alongside `tiles.wildloop.org` by the `mapshq-tiles` Cloudflare Worker declared in `stacksjs/wildloop` (`config/cloud.ts` -> `infrastructure.workers.tiles`, backed by the shared `wildloop-tiles` R2 planet PMTiles bucket):

- **Preconditions:** `mapshq.org` zone lives in the same Cloudflare account as the `mapshq-tiles` Worker with no conflicting `tiles.mapshq.org` DNS record, and Workers Analytics Engine is enabled on that Cloudflare account.
- **Cloudflare token permissions (on `wildloop` deploy):** `Zone: Read` and `Workers Routes: Edit` on the `mapshq.org` zone (in addition to `wildloop.org`).
- **Keyed access & usage metering (#159, #160):** the Worker binds KV namespace `MAPSHQ_KEYS` (`mapshq-tile-keys`) and Analytics Engine dataset `MAPSHQ_TILE_USAGE` (`mapshq_tile_usage`). MapsHQ publishes key status using `MAPS_TILE_KEYS_*` and collects hourly usage with `MAPS_TILE_USAGE_*`.
- **Verification:**
  ```bash
  curl -s https://tiles.mapshq.org/tiles.json | jq '{name, attribution, tiles: .tiles[0]}'
  curl -sI https://tiles.mapshq.org/tiles.json | grep -iE '^(http/|access-control-|etag|cache-control)'
  curl -s https://tiles.wildloop.org/tiles.json | jq '.tiles[0]'
  ```

## Secrets and the deploy workflow

Every production value is in the committed `.env.production`, each secret encrypted. The one
GitHub Actions secret is `DOTENV_PRIVATE_KEY_PRODUCTION`, the private key from `.env.keys`
(gitignored), which decrypts the rest. Set or change a value with:

```bash
./buddy env:set NAME --stdin --file .env.production
```

`.github/workflows/deploy.yml` runs `./buddy deploy --prod --yes` after CI passes on `main`, and on
manual dispatch. The encrypted keys the deploy itself reads are `DEPLOY_SSH_KEY` (the
login to the shared host), `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (the zone),
`PORKBUN_API_KEY` and `PORKBUN_SECRET_KEY` (the delegation) and `DEPLOY_AWS_ACCESS_KEY_ID` and
`DEPLOY_AWS_SECRET_ACCESS_KEY` (the AWS account, below). The `DEPLOY_*` keys are never sent to the
host.

Its last step waits until `/api/health/ready` says that the new commit is ready, and fails the run
when it is not after ten minutes (`scripts/wait-ready.ts`). Such a run has deployed and rolled
nothing back: go to `docs/runbooks/restart.md`.

### Rotating secrets (#94)

Every secret in `.env.production` is encrypted with dotenvx (`scripts/check-plaintext-secrets.ts` fails CI if a plaintext secret is committed). Rotate each credential in place, commit `.env.production`, and push so `.github/workflows/deploy.yml` rolls it out:

- **Deploy SSH key (`DEPLOY_SSH_KEY`):** generate a new ed25519 keypair, append the new public key to `ubuntu@184.197.11.148:~/.ssh/authorized_keys`, store the new private key via `./buddy env:set DEPLOY_SSH_KEY --stdin --file .env.production`, verify a deploy succeeds, then remove the old public key from `authorized_keys`.
- **AWS keys (`AWS_*` for the host, `DEPLOY_AWS_*` for the deploy):** see [AWS account](#aws-account), "Rotating a key".
- **Cloudflare API token (`CLOUDFLARE_API_TOKEN`, `MAPS_TILE_KEYS_API_TOKEN`, `MAPS_EDGE_KEYS_API_TOKEN`):** roll or mint a replacement token with identical zone/KV/Analytics Engine scopes, update with `./buddy env:set`, deploy, and revoke the previous token.
- **Porkbun API keys (`PORKBUN_API_KEY`, `PORKBUN_SECRET_KEY`):** generate a new API key pair in Porkbun, update with `./buddy env:set`, verify `./buddy dns:diff`, and delete the old pair. To roll back DNS delegation to Porkbun nameservers in an emergency, restore `curitiba.ns.porkbun.com` / `fortaleza.ns.porkbun.com` / `maceio.ns.porkbun.com` / `salvador.ns.porkbun.com` at Porkbun.
- **Stripe (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`):** roll the secret key in Stripe with a 24-hour expiry on the old key, update `.env.production`, deploy, then expire the old key. Rotate the webhook signing secret after adding a replacement endpoint or rolling in Stripe.
- **Dotenv private key (`DOTENV_PRIVATE_KEY_PRODUCTION`):** generate a fresh keypair (`npx dotenvx encrypt` with a new `.env.keys`), re-encrypt every secret in `.env.production`, update the `DOTENV_PRIVATE_KEY_PRODUCTION` GitHub Actions secret before pushing the re-encrypted `.env.production`, and delete the old private key once the deploy succeeds.

### MapsHQ Studio releases (#139)

`.github/workflows/release-desktop.yml` releases Studio when a `studio-v1.2.3` tag is pushed. It
runs `./buddy release:desktop` on an Apple silicon Mac: build with the Developer ID certificate,
notarize, staple, make the disk image, and publish it with a signed update manifest to
`s3://mapshq-artifacts/desktop-updates/`. The website reads that prefix: installed apps check
`/api/updates/{platform}/{arch}` when they open and once a day, and `/download` shows the version,
the file and its checksum. There is no Intel build: Pantry, which supplies the build's tools, has retired
that platform.

Its keys are in the committed `.env.production`, each encrypted like every other production value. The
workflow opens that file with `DOTENV_PRIVATE_KEY_PRODUCTION`, names any key that is missing before it
builds, and masks them all in its log. All but the team id, which is public, are in
`deployOnlyEnv` (`config/cloud.ts`), so a deploy never sends them to the box.

| Key | |
|---|---|
| `APPLE_CERTIFICATE_BASE64`, `APPLE_CERTIFICATE_PASSWORD` | The Developer ID Application certificate, as a base64 `.p12`, and its password. Expires 2028-01-22 |
| `APPLE_TEAM_ID` | The Apple Developer team |
| `APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_API_ISSUER_ID`, `APP_STORE_CONNECT_API_KEY` | The App Store Connect API key "MapsHQ Studio notarization" (the `.p8` text), with Developer access |
| `DESKTOP_UPDATE_PRIVATE_KEY` | Signs updates. Its public half is `UPDATE_PUBLIC_KEY` in `config/desktop.ts` |
| `STUDIO_AWS_ACCESS_KEY_ID`, `STUDIO_AWS_SECRET_ACCESS_KEY` | The `studio` identity's key, which can write only `desktop-updates/` (see "AWS account") |

To replace one, store the new value and commit the file:

```bash
./buddy env:set APPLE_CERTIFICATE_PASSWORD --stdin --file .env.production
```

- **Certificate:** make a signing request with a new private key, create a Developer ID Application
  certificate from it in the Apple Developer portal, and bundle both as a `.p12`. A release already
  notarized keeps opening after its certificate expires.
- **Update key:** `./buddy desktop:keygen` prints a pair. Installed apps trust only the public half they
  were built with, so losing the private half means none of them can be updated again. It can be recovered
  only with `DOTENV_PRIVATE_KEY_PRODUCTION`: keep a copy of that in the password manager.

Then release. The tag's message is what the app shows before it updates; add a changelog note tagged
`Studio` too, which `/download` links to.

```bash
git tag -a studio-v1.0.0 -m "The first release." && git push origin studio-v1.0.0
```

To check a release without publishing it, build it on a Mac with a throwaway key pair in
`DESKTOP_UPDATE_PUBLIC_KEY` and `DESKTOP_UPDATE_PRIVATE_KEY`; it writes the signed manifest locally:

```bash
STUDIO_VERSION=1.0.0 ./buddy release:desktop --dry-run
```

`.github/workflows/desktop.yml` rehearses the update itself whenever Studio changes: it installs an older
build, updates it from this checkout's own server (`DESKTOP_UPDATE_FEED_URL`) and withdraws the release
again. Those builds have no Developer ID, so the check that an update comes from the same developer is
only made between two published releases.

**Withdraw a bad release.** Run the workflow by hand with its version, or, with the `studio` identity's
key in the environment:

```bash
./buddy studio:withdraw 1.0.0
```

The feed then offers nothing, so no more apps update to it, and `/download` offers no file. Apps that
already updated stay on it until a higher version is out, so fix the problem and release one: the feed
never goes back to an older version, and an app refuses an update whose signature or checksum is wrong.

## The home page demo

The home page shows an illustration until a demo key is configured, then a live search on the
production API (#115). Make the key once, on MapsHQ's own project, on the box:

```bash
./buddy maps:demo-key --project <uuid>
```

It is a publishable key with only the `geocode` scope, and it works only from the origins in
`config/mapshq.ts` `demo.origins` (mapshq.org and www). Store what it prints as `MAPS_DEMO_KEY`:

```bash
./buddy env:set MAPS_DEMO_KEY --stdin --file .env.production
```

Every visitor shares the key, so the `v1` limiter gives each visitor (by address) `demo.perSecond`
requests a second of it rather than one budget for all (config/security.ts). Each demo session
that starts is counted as the `demo_query` product event, without its text. To retire the key,
revoke it on the project's API keys page and clear `MAPS_DEMO_KEY`; the page goes back to the illustration.

## Stripe

Keys, `buddy stripe:setup`, the webhook endpoint and its events, the failed-payment settings,
the legal entity on invoices, receipts and Stripe Tax: see [docs/api/billing.md](docs/api/billing.md#setting-up-stripe).

## Index releases

Releases are built on a rented builder, gated, and uploaded to the artifacts bucket with
`latest.json` naming the newest (docs/data/pipeline.md, #37 to #42).

The builder is the ts-cloud job machine `index-build` (`jobMachines` in `config/cloud.ts`,
`scripts/index-build.sh`, #38): a spot machine in us-west-2, next to the Overture bucket, that
checks the app out, runs `maps:build` on a SQLite database of its own, uploads the release to
`s3://mapshq-artifacts/releases/<id>/` when it passes the gate, and terminates itself. It holds
only the writer key, which can touch nothing but that bucket.

```bash
# Once, with the account's AWS keys: the bucket (private, encrypted, TLS only) and the IAM writer
# limited to it. The new key is written to a 0600 file, stored encrypted, and the file removed.
key=$(mktemp -d)/writer.json
bunx cloud job:setup index-build --credentials-out "$key"
for name in MAPS_BUILDER_AWS_ACCESS_KEY_ID MAPS_BUILDER_AWS_SECRET_ACCESS_KEY; do
  jq -j ".$name" "$key" | ./buddy env:set "$name" --stdin --file .env.production
done
rm -f "$key"

bunx cloud job:run index-build                              # build every launch country
MAPS_BUILD_COUNTRIES=LU MAPS_BUILD_UPLOAD=false bunx cloud job:run index-build   # a cheap trial
bunx cloud job:status index-build                           # and job:logs index-build
bunx cloud job:reap                                         # terminate finished runs, report outcomes
```

`MAPS_BUILDER_COMMIT` pins the commit (default: main), `MAPS_BUILD_RELEASE` the release id. The
run's `builds.json` (status, gate verdict, report) is uploaded to `jobs/index-build/<run>/`.
The serving host reads the bucket with `MAPS_ARTIFACTS_BUCKET` and `MAPS_ARTIFACTS_REGION`.

Taking a release live on the host is a separate, deliberate step (#41). `maps:load` and
`maps:sample --load` skip the canary, so outside development they refuse to touch the pointer:

```bash
./buddy maps:publish --release <id>   # fetch if needed, verify, load beside the live release, canary, switch
./buddy maps:rollback                 # back to the release the live one replaced
```

The swap is in place, on the shared host:

1. The release is fetched from the bucket if it is not under `/data/maps/releases/<id>`, and every
   file is checked against its manifest. A mismatch stops here.
2. Its documents are imported into a new Typesense collection beside the live one. A collection
   that already holds every document is reused.
3. Golden queries for its countries run against the new collection and Tier 2 files
   (`release.canaryRows`). A failure drops what was loaded and stops here.
4. The pointer (`/data/maps/current.json`) is written, naming the new release and the one it
   replaced. Each API process checks it every second, opens the new Tier 2 files, and switches its
   collection and files in one step; requests already running finish on the old pair.
5. The command waits until `/api/health/data` reports the release served, then marks the build
   published.

The replaced release stays in Typesense for 24 hours so a rollback is instant; then
`PruneEngineReleasesJob` drops it. While both are loaded, Typesense holds two copies of the index:
check its headroom before publishing (docs/runbooks/memory.md).

## AWS account

MapsHQ uses the Stacks AWS account (703490717390). Everything it has there is declared in
`config/cloud.ts` and tagged `Project=mapshq`, `Environment=production`:

| What | Declared in | Region |
|---|---|---|
| `mapshq-artifacts`: index releases (`releases/`) and builder runs (`jobs/`, expire after 30 days) | `infrastructure.storage.artifacts` | us-west-2, beside the Overture bucket and the builder |
| `mapshq-backups`: Postgres dumps, daily and weekly ([restore.md](docs/runbooks/restore.md)) | `infrastructure.storage.backups` | us-east-1, beside the host |
| Alarms on the shared host and their SNS topic `mapshq-production-alarms` ([alerts.md](docs/runbooks/alerts.md)) | `compute.monitoring.alarms` | us-east-1 |
| Budgets `ts-cloud-mapshq` ($50 a month) and `ts-cloud-mapshq.build-region` ($15 in us-west-2) | `budget`, `budgets` | account-wide |
| IAM users `mapshq-box`, `mapshq-deploy`, `mapshq-studio` and `mapshq-tiles`, each with one managed policy | `identities` (end of the file) | global |
| IAM user for the builder's writer key | `bunx cloud job:setup index-build` ([Index releases](#index-releases)) | global |

Both buckets are private (every public-access block on), SSE-S3 encrypted, and refuse requests
without TLS. Releases and the builder run in us-west-2; the serving host is in us-east-1.

The identities, and what each key may do:

- **`mapshq-box`**, the host's `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`: read
  `mapshq-artifacts`; read and write `mapshq-backups/postgres/`; launch, describe and reap the
  index builder in us-west-2, only with or on resources tagged `Project=mapshq`. Nothing else, no
  other bucket.
- **`mapshq-studio`**, `STUDIO_AWS_ACCESS_KEY_ID`/`STUDIO_AWS_SECRET_ACCESS_KEY`, read by the
  Studio release workflow and never sent to the host: read and write `mapshq-artifacts/desktop-updates/`, and nothing else.
- **`mapshq-tiles`**, `TILES_AWS_ACCESS_KEY_ID`/`TILES_AWS_SECRET_ACCESS_KEY` in the `.env.production`
  of `stacksjs/wildloop`, whose `Tiles` workflow builds the planet: launch, describe and reap a
  build machine in us-west-2, only with or on resources tagged `Project=mapshq-tiles`. Nothing else.
- **`mapshq-deploy`**, `DEPLOY_AWS_ACCESS_KEY_ID`/`DEPLOY_AWS_SECRET_ACCESS_KEY`, read by
  `buddy deploy` and never sent to the host: configure the two buckets, put and delete
  `mapshq-production-box-*` alarms, manage the `mapshq-production-alarms` topic, change
  `ts-cloud-mapshq*` budgets, and read instances, alarms, budgets and cost-allocation tags. Its
  statements are derived from the declarations (`accountReconcileStatements`), so a bucket or budget
  added to the config is covered at the next `--identities` run. It cannot touch IAM.

A deploy converges the buckets, alarms and budgets with the deploy key after the release is live
(not with `--hold-dns`, whose cutover deploy does it). It never changes the identities, so no key
can widen its own rights.

### Setting the account up

With the account's administrator credentials on your machine (an SSO session or a profile; never
in this repo):

```bash
bunx cloud account:apply --dry-run                    # what would change
keys=$(mktemp -d)/keys.json                           # a 0600 file nobody else reads
bunx cloud account:apply --identities --credentials-out "$keys"
jq -j .box.accessKeyId "$keys" | ./buddy env:set AWS_ACCESS_KEY_ID --stdin --file .env.production
jq -j .box.secretAccessKey "$keys" | ./buddy env:set AWS_SECRET_ACCESS_KEY --stdin --file .env.production
jq -j .deploy.accessKeyId "$keys" | ./buddy env:set DEPLOY_AWS_ACCESS_KEY_ID --stdin --file .env.production
jq -j .deploy.secretAccessKey "$keys" | ./buddy env:set DEPLOY_AWS_SECRET_ACCESS_KEY --stdin --file .env.production
jq -j .studio.accessKeyId "$keys" | ./buddy env:set STUDIO_AWS_ACCESS_KEY_ID --stdin --file .env.production
jq -j .studio.secretAccessKey "$keys" | ./buddy env:set STUDIO_AWS_SECRET_ACCESS_KEY --stdin --file .env.production
rm -rf "$(dirname "$keys")"
./buddy db:backup-key | ./buddy env:set DB_BACKUP_KEY --stdin --file .env.production   # once
```

Then commit `.env.production` and deploy. The run also activates the `Project` cost-allocation tag,
which the budgets filter on (billing data catches up within a day). Keep a copy of
`DOTENV_PRIVATE_KEY_PRODUCTION` outside GitHub and the host: it is what decrypts `DB_BACKUP_KEY`,
and no dump can be restored without that.

### Rotating a key

```bash
keys=$(mktemp -d)/keys.json
bunx cloud account:apply --identities --rotate box --credentials-out "$keys"   # or --rotate deploy, --rotate studio
# store the two values as above, commit, deploy, check /api/health/ready, then:
aws iam delete-access-key --user-name mapshq-box --access-key-id <the previous key id>
rm -rf "$(dirname "$keys")"
```

The previous key stays active until you delete it, so the host keeps working while the deploy rolls
the new one out; `account:apply` names it.

### Proving the limits

```bash
AWS_ACCESS_KEY_ID=<box key> AWS_SECRET_ACCESS_KEY=<…> aws s3 ls s3://hq-production-backups-703490717390   # AccessDenied
AWS_ACCESS_KEY_ID=<box key> AWS_SECRET_ACCESS_KEY=<…> aws s3 cp x s3://mapshq-artifacts/x                   # AccessDenied
AWS_ACCESS_KEY_ID=<deploy key> AWS_SECRET_ACCESS_KEY=<…> aws s3 ls                                          # AccessDenied
```

## Backups, alarms and restore

- **Backups and the restore drill (#95):** [docs/runbooks/restore.md](docs/runbooks/restore.md).
- **Alarms and budgets (#96):** [docs/runbooks/alerts.md](docs/runbooks/alerts.md).
- **On-call runbooks & SLOs (#111):** see [docs/operations/slo.md](docs/operations/slo.md), [docs/runbooks/restart.md](docs/runbooks/restart.md), and [docs/runbooks/memory.md](docs/runbooks/memory.md).
