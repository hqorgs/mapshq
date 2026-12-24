# Reverse geocoding

`GET /v1/reverse?lat=<lat>&lng=<lng>[&limit=<1-10>][&radius=<1-1000>][&types=<address,street,place,district,region,country,postcode,poi>][&language=<bcp47>][&include=<timezone,boundaries>]`

Returns the features nearest the coordinate, closest first, as `{ results, attribution }` with
ts-maps `GeocodingResult` items. It keeps the Gazetteer contract so ts-maps'
`GazetteerGeocoder.reverse` works against it unchanged.

## Resolution cascade

0. **Point of interest (`X-MapsHQ-Precision: poi`)**: only when `types` names `poi` (Pro and
   Business, `pois.md`): the nearest points of interest within 250 m, only those of the given
   categories with `categories=pharmacy,atm` (which implies `types=poi`). With other types named
   too and none that close, the cascade below answers.
1. **Address (`X-MapsHQ-Precision: address`)**: reads the containing zoom-16 quadkey cell and
   overlapping neighbour cells from the Tier 2 address store (`app/Search/tier2/CellReader.ts`),
   picks the nearest address points within `radius` (default **75 m**, maximum **1000 m**), and
   resolves their street documents by id. Rooftop and entrance points carry
   `confidence: "rooftop"`; parcel centroids carry `confidence: "interpolated"`.
2. **Street (`X-MapsHQ-Precision: street`)**: if no address point falls within `radius` (or `types`
   omits `address`), falls back to the nearest street within `max(radius, 250 m)` with
   `confidence: "street"`: the street of the nearest address in the same cells, or, where no
   address is that close, the nearest street centroid.
3. **Place (`X-MapsHQ-Precision: place`)**: if neither an address nor a street is found within
   range, falls back to the nearest populated place within 25 km (the #56 place-level behaviour),
   with no `confidence` property.

If the address store cannot be read, the answer comes from the later steps and carries
`X-MapsHQ-Degraded: 1`.

A point more than 25 km from any place (the open sea) answers `{ "results": [] }` with 200.

## Parameters

| Parameter | Description |
|---|---|
| `lat`, `lng` | Required WGS84 coordinate (`-90..90`, `-180..180`). |
| `limit` | Maximum results (`1..10`, default `5`). |
| `radius` | Address search radius in metres (`1..1000`, default `75`). |
| `types` | Optional comma-separated subset of `address,street,place,district,region,country,postcode`, plus `poi` where points of interest are served (`pois.md`). A `district`, `region` or `country` is never the nearest thing to a point, so a request for only those finds nothing: `include=boundaries` says which ones the point lies in. |
| `categories` | Optional comma-separated public categories from `GET /v1/categories`: only points of interest of those categories. Implies `types=poi`. |
| `language` | Optional BCP 47 language tag for alternate display names. |
| `include` | `timezone` adds `properties.timezone` (#154); `boundaries` adds `properties.boundaries` (#155). |

- Invalid or missing parameters answer `400` `invalid_parameter` naming the parameter (see `errors.md`).
- Billed per request.

Implementation: `app/Actions/Geocode/ReverseAction.ts`, `app/Search/reverse.ts`,
`app/Search/tier2/CellReader.ts`, `app/Jobs/BuildCellsJob.ts`.
