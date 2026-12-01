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

## DNS and Cloudflare

To be written by #91 (delegation and records), #92 (`tiles.mapshq.org`) and #93 (proxy, TLS,
origin lock).

## Secrets and the deploy workflow

To be written by #94. Until then `.github/workflows/deploy.yml` is inert: it skips when the
deploy secrets are not configured.

## Index releases

To be written by #41 (publish and swap) and #42 (scheduled refresh).

## Backups, alarms and restore

To be written by #95 and #96.
