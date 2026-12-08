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

A coordinate pair or a plus code as `q` (`48.8584, 2.2945`, `8FW4V75V+8Q`) is answered from the point
and never searched as text; `/v1/suggest` does the same. See `locations.md`.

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
