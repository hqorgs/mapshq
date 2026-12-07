# Deploying MapsHQ

MapsHQ runs on **one AWS EC2 box** (Graviton, `m7g.large`, 8 GiB) deployed by `buddy deploy`
through ts-cloud, with Typesense, Postgres and Redis on the box and a separate data volume. `mapshq.org` is
registered at Porkbun and its DNS is served by Cloudflare. Live since 2026-12-06.

Map tiles are **not** deployed from here: they stay in the existing R2 bucket behind the tiles
Worker declared in stacksjs/wildloop, which also answers on `tiles.mapshq.org`.

> Status: deployed (#89, #91, #94). The sections still marked "to be written" are
> filled in by the issue named in them.

## Topology

`config/cloud.ts` is the whole description:

- One `m7g.large` (2 vCPU, 8 GiB, arm64) in us-east-1 with a 30 GB gp3 root disk.
- A 60 GB gp3 data volume at `/data`, snapshotted daily (7 kept): the Typesense data directory
  (`/data/typesense`), the Tier 2 store and index releases (`/data/maps`).
- Typesense 30.2, Postgres and Redis as managed services on the box, each held to its line of the
  memory budget in `docs/adr/0001-search-architecture.md` by a systemd limit or a server setting.
- Three sites behind the rpx gateway: `main` (mapshq.org, with the scheduler and one queue worker),
  `api` (api.mapshq.org) and a redirect from `www`.
- Commands reach the box over SSM. Port 22 is closed and there is no deploy SSH key.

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
# Straight to the box: refused.
curl -sk -o /dev/null -w '%{http_code}\n' --resolve mapshq.org:443:52.200.164.234 https://mapshq.org/
# Through Cloudflare: 200, and an asset is a HIT on the second request.
curl -sI https://mapshq.org/ | grep -i '^server'
curl -sI https://mapshq.org/favicon.svg | grep -i cf-cache-status
```

Still to be written: #92 (`tiles.mapshq.org`).

## Secrets and the deploy workflow

Every production value is in the committed `.env.production`, each secret encrypted. The one
GitHub Actions secret is `DOTENV_PRIVATE_KEY_PRODUCTION`, the private key from `.env.keys`
(gitignored), which decrypts the rest. Set or change a value with:

```bash
./buddy env:set NAME --stdin --file .env.production
```

`.github/workflows/deploy.yml` runs `./buddy deploy --prod --yes` after CI passes on `main`, and on
manual dispatch. The encrypted keys the deploy itself reads are `AWS_ACCESS_KEY_ID` and
`AWS_SECRET_ACCESS_KEY` (the box, its volume and SSM), `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` (the zone) and `PORKBUN_API_KEY` and `PORKBUN_SECRET_KEY` (the delegation).
The AWS key is the Stacks account's; the least-privilege deploy identity of #88 replaces it.

Rotation is still to be written by #94.

## Stripe

Keys, `buddy stripe:setup`, the webhook endpoint and its events, the failed-payment settings,
the legal entity on invoices, receipts and Stripe Tax: see [docs/api/billing.md](docs/api/billing.md#setting-up-stripe).

## Index releases

To be written by #41 (publish and swap) and #42 (scheduled refresh).

## Backups, alarms and restore

To be written by #95 and #96.
