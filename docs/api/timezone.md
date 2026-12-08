# Timezone lookup

`GET /v1/timezone?lat=<lat>&lng=<lng>[&at=<moment>]`

Returns the IANA timezone a point is in, with its UTC offset, daylight-saving state and abbreviation
at a moment: now, or `at`.

```json
{
  "timezone": "America/New_York",
  "nautical": false,
  "utc_offset_seconds": -18000,
  "dst": false,
  "abbreviation": "EST",
  "at": "2026-03-08T06:59:59.000Z",
  "attribution": "Timezone boundaries from Timezone Boundary Builder, © OpenStreetMap contributors (openstreetmap.org/copyright), ODbL"
}
```

- **`at`** is an ISO 8601 date-time with a zone (`2026-03-08T07:00:00Z`, `2026-03-08T02:00:00-05:00`)
  or Unix seconds, within 100 years of now. Without it, the answer is for the moment of the request.
  The offset and `dst` follow the zone's rules at that moment, on either side of a change.
- **`dst`** is true when the offset is above the zone's standard offset that year (the lower of its
  January and July offsets), which holds in both hemispheres. Europe/Dublin, whose law calls summer
  time standard, is reported the usual way: `dst: true` in summer.
- **`abbreviation`** is the English abbreviation where one is in common use (`EST`, `CEST`, `AEST`,
  `IST`); elsewhere it is the tz database's numeric form, `-03` or `+0530`, and `GMT` at zero.
- **Open water** has an answer, not an error: the nautical zone for the longitude, 15° wide
  (`Etc/GMT+5` is five hours behind UTC; the sign is POSIX's, reversed), with `nautical: true`.
- **Borders.** The boundaries are not simplified, so a point near a border gets the dataset's own
  answer. A point exactly on a border always gets the same one of the two zones.
- **Disputed areas** follow the dataset, which follows the zone in use on the ground as mapped in
  OpenStreetMap.
- `invalid_parameter` names `lat`, `lng` or `at`. `unavailable` (503, `Retry-After`) means the
  release has no timezone index, or, rarely, that the boundaries name a zone this server's tz
  database does not have yet.
- `X-MapsHQ-Timezones` names the boundary release that answered (`2026f`).
- Billed as one request (`timezone_requests`, see `usage-metering.md`). Keys need the `geocode`
  scope.

## On geocoding results

`include=timezone` on `/v1/search`, `/v1/reverse` and `/v1/retrieve/{id}` adds
`properties.timezone`, the zone at each result's centre, at no extra cost. It is `null` when the
release has no timezone index. Offsets are not included; ask `/v1/timezone` for one.

## Where the boundaries come from

[Timezone Boundary Builder](https://github.com/evansiroky/timezone-boundary-builder), release
`2026f`, in its `with-oceans` form: every tz database zone on land and the nautical zones at sea.
It is built from OpenStreetMap and licensed under the ODbL (licence row S41 in
`docs/legal/data-licences.md`); every response carries its credit, and `/v1/attribution` lists it
under `datasets`.

`buddy maps:timezones` (or the `BuildTimezoneIndexJob`) downloads the release once and writes
`timezones.sqlite` into the release directory, next to the Tier 2 store; `buddy maps:sample` adds it
to sample releases. The index keeps every polygon's bounding box, and its rings cut into 0.25°
bands of integer microdegrees, stored as varint deltas (`app/Data/PolygonBands.ts`, shared with
the boundary index). A lookup tests the boxes that hold the point and counts how often a
ray from the point crosses one band of each polygon's edges, so it never reads a whole coastline:
about 0.1 ms at p95 for the full dataset (444 zones, 8.3 million vertices, 44 MB). The offsets come
from the server's own tz database at request time, so a change in a country's rules needs a runtime
update, not a new index.

Implementation: `app/Actions/Lookup/TimezoneAction.ts`, `app/Search/Lookup/TimezoneLookup.ts`,
`app/Search/Lookup/timezoneOffset.ts`, `app/Data/Timezones.ts`, `app/Data/PolygonBands.ts`.
