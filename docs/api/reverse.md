# Reverse geocoding

`GET /v1/reverse?lat=<lat>&lng=<lng>[&limit=<1-10>]`

Returns the **places** (cities, towns, villages) nearest the point, closest first, as
`{ results, attribution }` with ts-maps `GeocodingResult` items. It is the Gazetteer contract, so
ts-maps' `GazetteerGeocoder.reverse` works against it unchanged.

- **Precision is place-level.** Results are populated places, not addresses or streets, and carry no
  `confidence`. Every response says so with `X-MapsHQ-Precision: place`; address-level reverse
  geocoding (#140) will change that header, so clients can tell which they got.
- A point more than 25 km from any place (the open sea) answers `{ "results": [] }` with 200.
- Invalid or missing coordinates answer `invalid_parameter` naming `lat` or `lng` (see `errors.md`).
- `include=timezone` adds `properties.timezone` to each result (see `timezone.md`), and
  `include=boundaries` adds `properties.boundaries` (see `boundaries.md`); `include=timezone,boundaries`
  adds both.
- Billed per request.

Implementation: `app/Actions/Geocode/ReverseAction.ts`, `app/Search/reverse.ts`; places come from
GeoNames (#29).
