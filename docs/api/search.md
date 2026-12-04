# Forward geocoding

`GET /v1/search?q=<address>[&limit=][&lat=&lng=][&countries=][&bbox=][&language=][&types=]`

Geocodes a finished query: an address, a street or a place. It uses the same pipeline as
`/v1/suggest`, but matches the last word whole instead of as a prefix. Results are
`{ results, attribution }` with ts-maps `GeocodingResult` items; a resolved house number carries
`properties.confidence` (`rooftop`, `interpolated` or `street`). Each call is billed as one request,
never as a session.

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
