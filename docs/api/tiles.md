# Tiles and keys at the edge

Vector tiles come from `https://tiles.mapshq.org`, a Cloudflare Worker in front of the planet
archive (ADR 0005). `GET /v1/tiles.json` on the API returns the TileJSON that points there. The
Worker cannot ask this app whether a key is good on every tile request, so the app publishes the
answer to the Worker ahead of time (#159).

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

The Worker also writes one data point per tile, TileJSON or object served to a key into the
`MAPSHQ_TILE_USAGE` Analytics Engine dataset (index: the key hash; blobs: kind, cache tier, status,
archive; doubles: 1 and the bytes). Tiles are not billed at launch (ADR 0005); reading that dataset
into usage is #160.
