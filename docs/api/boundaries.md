# Boundary lookup

`GET /v1/boundaries?lat=<lat>&lng=<lng>[&levels=<levels>][&language=<tag>]`

Returns the administrative areas a point is in, country first, down to the neighbourhood where the
data has one.

```json
{
  "boundaries": [
    { "level": "country", "id": "6fc195b5-361b-487d-99a9-debff18b67c7", "name": "France", "iso_code": "FR" },
    { "level": "region", "id": "b2ff5988-9aa6-4fae-9b01-1c2700d2f567", "name": "Île-de-France", "iso_code": "FR-IDF" },
    { "level": "county", "id": "880f15ef-2f48-4504-9d13-e7de2ce08a64", "name": "Paris", "iso_code": null },
    { "level": "localadmin", "id": "2100ccaa-cf05-4981-81eb-f3b707a15ce6", "name": "Paris", "iso_code": null },
    { "level": "locality", "id": "8ac4f7a7-3596-4267-89a6-9ae3d1c6a634", "name": "Paris", "iso_code": null },
    { "level": "neighborhood", "id": "295cefcc-4a8e-4f61-8d17-ffa180d1fc0c", "name": "Paris 1er Arrondissement", "iso_code": null }
  ],
  "attribution": "Boundaries from Overture Maps Foundation divisions, © OpenStreetMap contributors (openstreetmap.org/copyright), ODbL"
}
```

## Levels

Overture's division levels, from the largest down. At most one area per level is returned, and a
country has only the levels its data has (the coverage page lists them per country, from the build).

| Level | What it is |
|---|---|
| `country` | A sovereign country |
| `dependency` | A dependent territory with its own ISO code, such as Greenland or the Faroe Islands |
| `region` | The first-level division: a US state, Canadian province, German Land, French région |
| `county` | The second level: a US county, French département, Spanish provincia |
| `localadmin` | A local administrative area above the locality, such as a French commune or a municipality |
| `locality` | A city, town or village |
| `macrohood` | A large district within a locality, such as a borough |
| `neighborhood` | A neighbourhood |
| `microhood` | A small area within a neighbourhood |

## Parameters and fields

- **`levels`** keeps only the levels named, comma-separated: `levels=country,region`.
- **`language`** is a BCP 47 tag (`en`, `fr`, `pt-BR`). A name in that language, or in its base
  language, replaces the primary name where the data has one; otherwise `name` is the primary name,
  usually in the local language (`België`, `Schweiz / Suisse / Svizzera / Svizra`).
- **`id`** is Overture's id for the division (GERS), stable across releases while the division
  exists. It is the boundary layer's own id: places in search results carry GeoNames ids, and the
  two are never matched (licence row S42 keeps the layers apart).
- **`iso_code`** is ISO 3166-1 alpha-2 for a country or dependency and ISO 3166-2 for a region
  (`US-NY`, `FR-IDF`); null below that.
- **No areas** is an empty list, not an error: open sea, or a country outside the launch countries.
  Only land areas are indexed, so a point in territorial waters has none either.
- **Borders.** Each level is simplified (Douglas-Peucker, topology kept), so a point within the
  level's tolerance of a border may get either side, always the same one: about 110 m for
  countries, 55 m for regions, 22 m for counties and local admin areas, 11 m for localities and
  5.5 m for neighbourhoods. Where two areas of one level hold a point, the lower id answers.
- `invalid_parameter` names `lat`, `lng`, `levels` or `language`. `unavailable` (503,
  `Retry-After`) means the release has no boundary index.
- `X-MapsHQ-Boundaries` names the Overture release the areas came from (`2026-11-18.0`).
- Billed as one request (`boundary_requests`, see `usage-metering.md`). Keys need the `geocode`
  scope.

## On geocoding results

`include=boundaries` on `/v1/search`, `/v1/reverse` and `/v1/retrieve/{id}` adds
`properties.boundaries`, the areas at each result's centre in the same shape, at no extra cost. It
is `null` when the release has no boundary index. `include=timezone,boundaries` adds both.

## Where the boundaries come from

Overture Maps' [divisions theme](https://docs.overturemaps.org/guides/divisions/), the
`division_area` land areas of the launch countries, from the release the build pins. It is ODbL,
with OpenStreetMap as its main source (licence row S42 in `docs/legal/data-licences.md`), so the
boundary index is kept apart from the search index and the places tier: every response carries the
credit, `/v1/attribution` lists it under `datasets`, and nothing from it is written into an
address, street or place record.

`buddy maps:boundaries` (or the `BuildBoundaryIndexJob`) stages the areas from Overture's bucket
once per release, simplified per level, and writes `boundaries.sqlite` into the release directory;
`buddy maps:sample` adds the sample area's boundaries to sample releases. For the 2026-11-18.0
release the launch countries have 436,000 divisions, 613,000 polygons and 46 million vertices after
simplification (163 million before): a 395 MB index, written in about 25 seconds from the staged
file. Opening it reads one array of polygon boxes (about 20 ms); a lookup tests the boxes in the
point's 0.25° band and counts ray crossings against one band of each polygon's edges, as the
timezone index does: 0.05 ms at p50 and 0.7 ms at p95 for random points, 0.24 ms at p95 in central
Paris.

Implementation: `app/Actions/Lookup/BoundariesAction.ts`, `app/Search/Lookup/BoundaryLookup.ts`,
`app/Data/Boundaries.ts`, `app/Data/PolygonBands.ts`.
