# Forward geocoding

`GET /v1/search?q=<address>[&limit=][&lat=&lng=][&countries=][&bbox=][&language=][&types=]`

Geocodes a finished query: an address, a street or a place. It uses the same pipeline as
`/v1/suggest`, but matches the last word whole instead of as a prefix. Results are
`{ results, attribution }` with ts-maps `GeocodingResult` items; a resolved house number carries
`properties.confidence` (`rooftop`, `interpolated` or `street`). Each call is billed as one request,
never as a session.

`include=timezone` adds `properties.timezone`, the IANA zone at each result's centre, here and on
`/v1/retrieve/{id}` (see `timezone.md`); `include=boundaries` adds `properties.boundaries`, the
administrative areas there (see `boundaries.md`). Both together: `include=timezone,boundaries`.

`types` narrows the answer to a comma-separated subset of `address`, `street`, `place` (a town or
city), `district`, `region`, `country` and `postcode`. Without it every one of these can answer.
A district, region or country has a `bbox` around its towns, and `properties.city` is null.
Where two places share both name and state, all but the best known are answered with their district
too: `text` is `Hart, Weiz, Styria`, and `properties.district` is `Weiz`. It is absent everywhere else.

`types=poi` adds points of interest (businesses, landmarks, stations) on Pro and Business; see
`pois.md`. Without `types` they are left out, so address search answers as before.
`categories=coffee,bakery` narrows them to public categories from `GET /v1/categories`.

A coordinate pair or a plus code as `q` (`48.8584, 2.2945`, `8FW4V75V+8Q`) is answered from the point
and never searched as text; `/v1/suggest` does the same. See `locations.md`.

## Repeated queries

`/v1/suggest` and `/v1/search` keep their answers in an in-process cache (#60,
`app/Search/ResultCache.ts`), so a query many people type reaches the engine once. A cached answer
is the answer the pipeline would give, and it is authenticated, rate limited and billed like any
other.

- **The key**: the endpoint, `q` trimmed, single-spaced and lower-cased, every other parameter as sent
  (`countries` in the order given), and the release. `lat`/`lng` count to 0.01° (about 1.1 km), the
  precision the engine sorts by, for cached and computed answers alike.
- **Not cached**: `debug=1` answers, and degraded ones (`X-MapsHQ-Degraded: 1`).
- **Lifetime**: `ttlSeconds` (default 5 minutes). A release swap empties the cache.
- **`Server-Timing`** adds `cache;desc=hit` or `cache;desc=miss` with the lookup time. A hit lists no
  pipeline stages.

Settings live in `config/mapshq.ts` under `suggest.resultCache`: `maxEntries` (default 50,000;
`MAPS_RESULT_CACHE_ENTRIES`, 0 turns it off), `maxBytes` (default 64 MB), `ttlSeconds` and
`logIntervalSeconds`. Each API process has its own cache. The counters are in
`GET /api/admin/release` under `resultCache`, and in a log line every `logIntervalSeconds` while there
is traffic (`docs/operations/logging.md`).

A process that starts serving a release in production asks for the words most addresses begin with
(`rue`, `calle`, `via`) itself, one at a time (`app/Search/warm.ts`), and keeps every engine answer
that took 50 ms or more (`typesense.costlyMs`). So nobody is the first to wait for them.

### At the edge

In front of the API, a Cloudflare Worker answers repeats from the data centre nearest the caller
(#62, [ADR 0011](https://github.com/hqorgs/mapshq/blob/main/docs/adr/0011-api-edge-cache.md)). It checks the key before answering: the key must be
known to it, a publishable key must come from one of its origins, and a secret key must not come from
a browser. Every answer it serves is passed on to the API in the background, which checks limits and
bills it exactly as if the API had answered it. A key the API refuses stops being answered at the edge.

- **Shared answers only**: no `debug`, `permanent` or `proximity=ip` requests, no keys with an IP
  allowlist, and no projects with [overlay places](overlays.md) or pinned to the EU or a
  dedicated instance. Those always reach the API.
- **Lifetime**: 5 minutes (`config/mapshq.ts` `edge.cacheSeconds`, `MAPS_EDGE_CACHE_SECONDS`). A
  release switch moves the edge to the new release within about two minutes.
- **`X-MapsHQ-Cache`**: `edge` on an answer from the edge, `miss` when it looked and forwarded. An
  edge answer carries no `X-HQ-Usage`, `X-MapsHQ-Billable`, `X-MapsHQ-Session` or `Server-Timing`.

## With ts-maps

The endpoint speaks the Gazetteer contract, so ts-maps needs no MapsHQ-specific code:

```ts
import { GazetteerGeocoder } from 'ts-maps/services'

const geocoder = new GazetteerGeocoder({ baseUrl: 'https://api.mapshq.org/v1', headers: { 'X-MapsHQ-Key': key } })
```

`geocoder.search(q)` calls `/v1/search` and `geocoder.reverse(point)` calls `/v1/reverse`
(`reverse.md`). ts-maps' server conformance suite (`ts-maps/testing`) runs against both in
`tests/feature/search/search.test.ts`.

## Why a result ranked where it did

With `debug=1`, `/v1/suggest` and `/v1/search` add `debug`: one entry per result, in the same order.
It is returned only to a secret key holding the `debug` scope (`api-keys.md`) and to the dashboard
playground (#124), and a response carrying it is `Cache-Control: no-store`. Without either the flag
is ignored, so a browser key can never read it.

| Field | Meaning |
|---|---|
| `id`, `kind` | The result's id and kind (`address`, `street`, `place`, ...) |
| `relevance` | The result's `relevance`, from `tier` and `blend` (`config/mapshq.ts` `rank.buckets`) |
| `bucket`, `tier` | The text-match bucket the result fell in, and the tier it ranks by (fewer typos and dropped words rank higher) |
| `number`, `distance`, `importance` | Each part on a 0-1 scale: a house-number hit, nearness to `lat`/`lng`, and importance |
| `shares` | `[{ part, weight }]`: the weights of the parts that counted; a part is left out when the query has no house number or no point |
| `blend` | `sum(weight * part) / sum(weight)` over `shares`: what orders results within a tier |
| `text` | `{ score, typos, droppedTokens, fields }`: the engine's text score, typos spent, words not matched, and which fields matched (`name`, `locality`, `region`, `postcodes`, ...) |
| `distanceMeters` | From `lat`/`lng`, when given |
| `importanceRaw` | The street's or place's importance before scaling |
| `resolution` | When a house number was typed: `{ numberHit, confidence, accuracy, houseNumber }` |
| `hypothesis` | How the query was read: `{ index, reason, country, source, houseNumber, postcode, unit }` |

Implementation: `app/Search/suggest.ts` (`DebugEntry`), `app/Search/rank.ts`, `app/Search/debug.ts`.
