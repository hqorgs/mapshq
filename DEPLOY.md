# Deploying MapsHQ

MapsHQ runs on **one AWS EC2 box** (Graviton, `m7g.xlarge`, 16 GiB) deployed by `buddy deploy`
through ts-cloud, with Typesense, Postgres and Redis on the box, a separate data volume, and
Cloudflare in front. `mapshq.org` is registered at Porkbun and its DNS is delegated to Cloudflare.

Map tiles are **not** deployed from here: they stay in the existing R2 bucket behind the tiles
Worker declared in stacksjs/wildloop, which also answers on `tiles.mapshq.org`.

> Status: not deployed yet. AWS server mode in Stacks and ts-cloud is being completed upstream
> (stacksjs/stacks#3579, stacksjs/ts-cloud#250 to #258). Each section below is filled in by the
> issue named in it.

## Topology

To be written by #89 (`config/cloud.ts`) and #90 (first deploy).

## Public API paths

The `api` site runs the Stacks API server on port 3008 and serves every route file from the root,
with the prefix its key in `app/Routes.ts` gives it: `routes/v1.ts` answers under `/v1`,
`routes/api.ts` (dashboard and account routes) under `/api`. Once `api.mapshq.org` points at that
site (#89, #93), a route reaches customers at the same path, so `route.get('/suggest', ...)` in
`routes/v1.ts` is `https://api.mapshq.org/v1/suggest`, the path ADR 0004 promises. Locally it is
`http://localhost:3008/v1/suggest`.

## DNS and Cloudflare

To be written by #91 (delegation and records), #92 (`tiles.mapshq.org`) and #93 (proxy, TLS,
origin lock).

## Secrets and the deploy workflow

To be written by #94. Until then `.github/workflows/deploy.yml` is inert: it skips when the
deploy secrets are not configured.

## Stripe

Keys, `buddy stripe:setup`, the webhook endpoint and its events, the failed-payment settings,
the legal entity on invoices, receipts and Stripe Tax: see [docs/api/billing.md](docs/api/billing.md#setting-up-stripe).

## Index releases

To be written by #41 (publish and swap) and #42 (scheduled refresh).

## Backups, alarms and restore

To be written by #95 and #96.
