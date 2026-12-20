# The API edge cache (#62)

`mapshq-api-edge` is a Cloudflare Worker on `api.mapshq.org/v1/suggest*` and
`api.mapshq.org/v1/search*`. It answers repeated suggest and search requests from Cloudflare's
cache, and replays each answer to the origin so the origin checks and bills it. The design is in
[ADR 0011](../adr/0011-api-edge-cache.md), and the Worker is `cloud/workers/api-edge.ts`.

It fails open. A request it can't cache goes to the origin untouched, and so does a request whose
key the KV store doesn't list, or any request when the KV binding is missing.

## Turning it on

1. **Give the deploy token** (`CLOUDFLARE_API_TOKEN`, the account holding the `mapshq.org` zone)
   these permissions:
   - **Workers Scripts: Edit**
   - **Workers Routes: Edit**
   - **Workers KV Storage: Edit**
   - **Zone > Cache Purge**, for the purge of a replaced release
2. **Let the app publish the key store.** Put these in `.env.production`, encrypted:
   - `MAPS_EDGE_KEYS_ACCOUNT_ID`
   - `MAPS_EDGE_KEYS_API_TOKEN`, a token with Workers KV Storage: Edit

   Both fall back to the tile key store's `MAPS_TILE_KEYS_*`. `PublishEdgeKeysJob` runs every five
   minutes (`app/Scheduler.ts`) and on every key change. It writes one entry per key the edge may
   answer for, plus the live release, into the `mapshq-api-keys` namespace.
3. **Declare the Worker:** set `MAPS_EDGE_WORKER=true` in `.env.production`, then deploy.
   `config/cloud.ts` then declares `workers.apiEdge` with its routes and the KV binding, and
   `buddy deploy` bundles, uploads and routes it.
4. **Keep `/v1` in `bypassPaths`** (`config/cloud.ts`). The Worker uses the Cache API, not cache
   rules.

## Checking it

- Call `/v1/suggest` twice with the same query. The first answer carries `X-MapsHQ-Cache: miss`
  and the second `X-MapsHQ-Cache: edge`.
- The origin's log shows the replay (`X-MapsHQ-Edge: replay`, answered 204), and the request
  counts in the customer's usage exactly once.
- After a publish, answers carry the new `X-MapsHQ-Release` within a minute. The release is part
  of the cache key, and the old release's `Cache-Tag` is purged.
- The hit ratio is in Cloudflare's Workers analytics for `mapshq-api-edge`. Record it on #62 after
  a day of traffic.

## Turning it off

Remove `MAPS_EDGE_WORKER` and deploy. ts-cloud records the routes it added: a route that leaves
the list is reported on every deploy and stays until `pruneRoutes` is set. To take traffic off the
Worker at once, delete its routes in the Cloudflare dashboard (Workers & Pages → mapshq-api-edge →
Settings → Domains & Routes). The origin answers everything either way.
