# Tilequery

`GET /v1/tilequery/{lng},{lat}[?radius=<m>][&limit=<n>][&layers=<layers>][&geometry=<types>][&dedupe=<bool>]`

Returns the map features at a point, or within `radius` metres of it, read from the same planet
vector tiles a map loads: is this point on water, which road is nearest, is it inside a park.

```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "id": 345133,
      "geometry": { "type": "Point", "coordinates": [-122.2585, 37.8025] },
      "properties": {
        "class": "lake",
        "intermittent": 0,
        "tilequery": { "distance": 0, "geometry": "polygon", "layer": "water" }
      }
    }
  ],
  "attribution": "© OpenMapTiles (openmaptiles.org), © OpenStreetMap contributors (openstreetmap.org/copyright), ODbL"
}
```

Each feature is the point of the map feature **nearest the query**: the query point itself when a
polygon holds it (`distance` 0), otherwise the nearest point on the polygon's edge, on the line, or
the point feature itself. `properties` are the feature's tile properties as the tile carries them,
plus `tilequery`: `distance` in metres (two decimals), the feature's `geometry` type (`point`,
`linestring`, `polygon`) and its `layer`. Features come nearest first; equal distances keep tile
order.

## Parameters

- **`{lng},{lat}`** in the path, longitude first as in GeoJSON: `/v1/tilequery/-122.2585,37.8025`.
- **`radius`**, metres, 0 to 1,000, default 0. At 0 only polygons holding the point (and features
  exactly on it) are returned.
- **`limit`**, 1 to 50, default 5.
- **`layers`**, comma-separated tile layers to search: `layers=water,transportation`. Default all.
- **`geometry`**, comma-separated types to keep: `geometry=linestring`. Default all.
- **`dedupe`**, default `true`: one result per feature. Tiles repeat features near their edges, so a
  query near one may see a feature twice; the nearest copy is kept. Features are told apart by layer,
  geometry type and id, or by their properties where they have no id. `false` returns every copy.

`invalid_parameter` names `coordinates`, `radius`, `limit`, `layers`, `geometry` or `dedupe`.

## Layers

The planet uses the [OpenMapTiles schema](https://openmaptiles.org/schema/): `water`, `waterway`,
`landcover`, `landuse`, `park`, `boundary`, `aeroway`, `transportation`, `transportation_name`,
`building`, `housenumber`, `place`, `poi`, `mountain_peak`, `water_name` and `aerodrome_label`. Their
fields are in the `vector_layers` of `GET /v1/tiles.json`. Tiles carry the schema's own properties,
not MapsHQ's place or address records.

## What the results reflect

- **The tiles at one zoom.** The API reads the archive's most detailed zoom (14), the one a map
  shows at street level, and states it in `X-MapsHQ-Tile-Zoom`. A tile stores geometry on a grid of
  4,096 units a side, about half a metre at mid latitudes, so distances are exact for the geometry
  the tile has, which can differ from the ground by about that much on top of the source data's own
  accuracy.
- **The current planet build**, named in `X-MapsHQ-Tileset` (`planet/20261206`). A new build is
  picked up within a minute of the tiles Worker serving it.
- **Distances** are measured in the tile's grid, which near a point has the same scale in every
  direction (Web Mercator is conformal): the error against a great-circle distance is under 0.2% at
  every radius allowed.

## Licence

The tiles are built from OpenStreetMap (ODbL) in the OpenMapTiles schema (licence row S43 in
`docs/legal/data-licences.md`). Every response carries the credit as `attribution`, and
`/v1/attribution` lists it under `datasets`; show it wherever results are displayed. Each answer
is a handful of features near one point; harvesting tile data systematically through the API is
not allowed.

## Errors, caching and billing

- `unavailable` (503): the tile service could not be reached or failed (`Retry-After: 30`), or
  this server is not configured for tilequery (`Retry-After: 300`).
- `Cache-Control: private, max-age=300`. Tiles change only with a planet build, at most weekly.
- Keys need the `tiles` scope, publishable or secret. Billed as one request (`tilequery_requests`,
  see `usage-metering.md`).

## How it works

`app/Tiles/TileReader.ts` reads `/{z}/{x}/{y}.pbf` from `tiles.mapshq.org`, the tiles Worker in
front of the R2 archive (ADR 0005), with GET requests only; the Worker reads the archive with
PMTiles range requests and keeps tiles in its edge cache, so the API makes no request to the bucket
and writes nothing. The tile URL and zoom range come from the Worker's own TileJSON. Tiles are
read with `tiles.query.key` (`MAPS_TILEQUERY_KEY`), a publishable key with the `tiles` scope that
MapsHQ keeps for its own team (`buddy maps:tile-key`), which static maps read with too; the Worker counts those tiles against it, while the caller is billed
the tilequery request. Without it the endpoint answers 503.

`app/Tiles/FeatureQuery.ts` reads every tile the radius reaches (the point's own, and its
neighbours where the radius crosses a tile edge), tests polygons by even-odd ray crossing, measures to lines and points in the tile grid,
and converts the nearest point back to longitude and latitude. Decoded tiles, geometry already read
into flat integer arrays, are kept in process in an LRU (`tiles.query.cache`: 256 tiles, 128 MB by
an estimate calibrated against the heap; a dense city tile takes about 3 MB), so a busy area is
decoded once.

Measured with `buddy bench:tilequery` (`docs/benchmarks/tilequery.md`, 2026-12-08, planet
`20261206`): with an area's tiles decoded, p95 is 1.1 ms at radius 0, 1.5 ms at 50 m and 15 ms at
1,000 m (50 features ranked), against a target of 150 ms. A request whose tiles are not kept reads
them from the Worker's edge cache and decodes them: p50 81 ms and p95 164 ms from a home
connection, less from the API box. One dense area's tiles at the largest radius take about 100 MB
decoded, within the cache's 128 MB.

Implementation: `app/Actions/Tiles/TilequeryAction.ts`, `app/Tiles/tilequery.ts`,
`app/Tiles/TileReader.ts`, `app/Tiles/FeatureQuery.ts`.
