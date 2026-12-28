# Tiles and keys at the edge

Vector tiles come from `https://tiles.mapshq.org`, a Cloudflare Worker in front of the planet
archive (ADR 0005). `GET /v1/tiles.json` on the API returns the TileJSON that points there. The
Worker cannot ask this app whether a key is good on every tile request, so the app publishes the
answer to the Worker ahead of time (#159).

## TileJSON and attribution

`GET /v1/tiles.json` returns the Worker's own TileJSON for `tiles.mapshq.org` (#161,
app/Tiles/tilejson.ts). The current archive in the tile URLs (`/planet/<build>/{z}/{x}/{y}.pbf`), the vector layers
and the name and attribution the Worker presents on that host pass through unchanged. The API adds
only the caller's key: every tile URL gets `?key=<publishable key>`, as the Worker writes them for a
TileJSON requested with `?key=`, so a map library loads each tile with the key.

- It takes a **publishable key** with the `tiles` scope. A secret key is refused with
  `scope_not_allowed`, as at the edge, since the tile URLs carry the key.
- The API fetches the document with the key in the `X-MapsHQ-Key` header, which the Worker answers
  with its keyless, cacheable document, and keeps it for the Worker's `max-age` (a minute), shared by
  every caller. The response is `Cache-Control: private` because it holds the caller's key.
- A key the Worker has not heard of yet (it reaches the edge within about two minutes of being
  created or changed) gets `503 unavailable` with `Retry-After: 60`; an edge that cannot be reached
  or answers without a TileJSON gets `503` with `Retry-After: 30`. Nothing is kept from a failure.

The attribution on `tiles.mapshq.org` is set in the Worker (wildloop `cloud/workers/mapshq-tiles.ts`,
`MAPSHQ_TILEJSON`), the single place it is written:

> © MapsHQ © OpenMapTiles © OpenStreetMap contributors

OpenStreetMap's licence (ODbL) requires the "© OpenStreetMap contributors" credit wherever the map
is shown, and the OpenMapTiles schema asks for its own. ts-maps shows a source's TileJSON
`attribution` in the map's attribution control, so a map built from `/v1/tiles.json` displays the
credits without further setup; keep that control visible. `tiles.wildloop.org` keeps its own
TileJSON, untouched.

## Which keys load tiles

A key loads tiles on `tiles.mapshq.org` when all of these hold:

- it is **publishable** (`mapshq_pk_…`). A secret key in a tile URL is refused with
  `secret_key_in_url`, and in the header with `scope_not_allowed`;
- it has the **`tiles`** scope;
- it is not revoked, suspended or past its expiry, and its team is not suspended;
- the browser's `Origin` (or else its `Referer`) matches one of the key's origins, with the same rule
  as the API: an exact origin, or `https://*.example.com` for any subdomain. A request with neither
  header, from a native app or a server, is not origin-checked.

The key goes in the `X-MapsHQ-Key` header or, since map libraries build tile URLs themselves, as
`?key=` on the tile and TileJSON URLs. Refusals are the API's problem+json errors (`errors.md`), and
are never cached. A key that may not load tiles gets `invalid_key`, whatever the reason.

## How a change reaches the edge

`app/Tiles/keyStatus.ts` writes one entry per key that may load tiles into a Workers KV namespace the
Worker binds as `MAPSHQ_KEYS`:

| | |
|---|---|
| Key | The SHA-256 hex of the full key, the digest `api_keys.key_hash` already holds |
| Value | `{ "active": true, "origins": ["https://shop.example"], "expires": 1893456000000 }`; `expires` (Unix ms) only for a key with an expiry |
| Metadata | `{ "v": "<fingerprint>" }`, a hash of the value, so a run can tell what changed without reading values |

Every other key is absent. A run compares the database with the namespace and writes only what is
new or changed, and deletes only key hashes that should no longer be there; anything else in the
namespace is left alone. A key with an expiry is also given a KV expiration, so it disappears even if
no run happens at that moment, and the Worker refuses it past `expires` regardless.

`PublishTileKeysJob` runs:

- every five minutes, from `app/Scheduler.ts`;
- soon after a key is created, changed, rotated or revoked (`app/Listeners/Tiles/PublishTileKeys.ts`),
  and after a key or a team is suspended or reinstated. These queue one unique job, so a burst of
  changes queues a single run.

The Worker remembers a key's entry for a minute, and KV takes up to about a minute to show a write
everywhere. **A revoked key stops loading tiles within about two minutes**, against at most
`auth.apiKeys.cacheTtlSeconds` (30 s) on the API.

## Configuration

`config/mapshq.ts` `tiles.keys`:

| Setting | Env | Default |
|---|---|---|
| `namespace` | `MAPS_TILE_KEYS_NAMESPACE` | `mapshq-tile-keys` |
| `accountId` | `MAPS_TILE_KEYS_ACCOUNT_ID` | none |
| `apiToken` | `MAPS_TILE_KEYS_API_TOKEN` | none |

The account is the Cloudflare account that runs the tiles Worker; the token needs
**Workers KV Storage: Edit** there. The namespace is found by title and created if missing, and the
Worker's deploy (wildloop `config/cloud.ts`, `kvNamespaces: { MAPSHQ_KEYS: 'mapshq-tile-keys' }`)
does the same, so neither side has to go first. Without an account id and token nothing is
published, and the Worker, finding no entries, refuses every key.

## Usage

The Worker writes one data point per tile, TileJSON or object served to a key into the
`MAPSHQ_TILE_USAGE` Analytics Engine dataset (index: the key hash; blobs: kind, cache tier, status,
archive; doubles: 1 and the bytes). The write happens after the response, through `waitUntil`, so
counting never slows a tile down.

`CollectTileUsageJob` runs every ten minutes (app/Tiles/usage.ts) and reads the dataset back with
the SQL API, per key hash, hour and kind, into `tile_usage_hours`:

- **The unit is a served tile.** 200, 204 (an empty tile), 206 and 304 count, from any cache tier
  alike; a refusal never counts. TileJSON documents are counted apart and are not part of the unit.
- **Counts are Analytics Engine's estimates.** It samples heavy traffic, and each point carries the
  number of requests it stands for (`SUM(_sample_interval)`).
- **Collecting twice never counts twice.** Each row holds the hour's whole count as last read, and
  a run writes over it. Every run reads the last three hours again, so a late data point is picked
  up, and the hour in progress is read until it closes.
- **A collector that was down catches up.** A cursor (`tile_usage_cursors`) keeps the first hour not
  yet known to be complete; runs read from there, 72 hours at a time, back as far as Analytics
  Engine keeps data (three months).
- **Traffic shows within about fifteen minutes**: five for a point to become queryable, plus the
  ten-minute schedule.
- **Revoked keys still count** for what they loaded before they were revoked. Hashes that match no
  key (deleted keys) are skipped and reported in the job's log line.

Tile usage appears as `tiles` in `GET /v1/usage` (with `daily` per day when `daily=1`), as a `tiles`
reading with no limit in the HQ usage route, and on the dashboard overview. Tiles are counted, not
billed or limited (ADR 0005). `X-HQ-Usage` stays about the API's own meters: tile responses come
from the Worker, not from MapsHQ.

`config/mapshq.ts` `tiles.usage`:

| Setting | Env | Default |
|---|---|---|
| `dataset` | `MAPS_TILE_USAGE_DATASET` | `mapshq_tile_usage` |
| `accountId` | `MAPS_TILE_USAGE_ACCOUNT_ID` | the key store's account |
| `apiToken` | `MAPS_TILE_USAGE_API_TOKEN` | the key store's token |
| `lookbackHours` | `MAPS_TILE_USAGE_LOOKBACK_HOURS` | 3 |
| `settleMinutes` | `MAPS_TILE_USAGE_SETTLE_MINUTES` | 5 |
| `maxHoursPerRun` | `MAPS_TILE_USAGE_MAX_HOURS` | 72 |

The token needs **Account Analytics: Read** on the Worker's account. One token with both that and
Workers KV Storage: Edit serves the key store and usage. Without an account and token nothing is
collected.

## Hosted styles

`GET /v1/styles/{spec}` serves MapsHQ's built-in Mapbox/MapLibre GL Style Spec v8 documents
(`light.json`, `dark.json`, and immutable versioned URLs such as `light@1.json`). Source URLs
pointing to `tiles.mapshq.org` carry your publishable key automatically.

- Multi-value OpenStreetMap labels separated by semicolons (for example `América do Sul;América del Sur`)
  render only their first value.
- Pass `language=<BCP 47 tag>` to localize map labels to a visitor's language. The style prefers
  `name:<lang>` and `name_<lang>` from the OpenMapTiles vector tiles, then `name:latin` for
  Latin-script languages, and falls back to the local `name`.

```bash
curl -H "X-MapsHQ-Key: $MAPSHQ_PK" \
  "https://api.mapshq.org/v1/styles/light.json?language=de"
```

Pass `language` on custom styles (`GET /v1/styles/{owner}/{spec}?language=de`) the same way.
Malformed language tags return `400 invalid_parameter`.
