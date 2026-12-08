# MapsHQ Data Platform APIs (Datasets, Tilesets, Geofencing, Boundaries & Exports)

## Datasets API (`#181`)
Project-scoped GeoJSON feature collections. Read endpoints require `datasets` scope; mutations require `datasets:write`.
- `GET/POST /v1/datasets`, `GET/PATCH/DELETE /v1/datasets/{id}`
- `GET/POST /v1/datasets/{id}/features` (supports `?bbox=west,south,east,north&limit=&offset=`)
- `GET/PUT/DELETE /v1/datasets/{id}/features/{featureId}`
- `POST /v1/datasets/{id}/import` (GeoJSON `FeatureCollection` or NDJSON)

## Hosted Customer Tilesets (`#182`)
Turn any Dataset into a versioned PMTiles vector tileset (stored separately from the planet basemap):
- `POST /v1/tilesets` (`{ dataset_id, name, minzoom, maxzoom, tileset_id? }`)
- `GET /v1/tilesets/{id}`, `DELETE /v1/tilesets/{id}`
- `GET /v1/tilesets/{id}/tiles.json` (TileJSON 3.0.0 with immutable versioned tile URLs)
- `GET /v1/tilesets/{id}/v{version}/{z}/{x}/{y}.mvt`

## Geofencing (`#183`)
Polygon and circle geofences with server-side crossing state, configurable `dwell_seconds` boundary jitter debouncing, and signed customer webhooks (`geofence.entered`, `geofence.exited`):
- `GET/POST /v1/geofences`, `PATCH/DELETE /v1/geofences/{id}`
- `POST /v1/geofences/evaluate` (`{ subject, lat, lng, timestamp? }`, metered under `geofence_evaluations`)

## Boundaries Product (`#184`)
Paid Pro/Business entitlement for administrative and postcode boundary downloads with stable feature IDs for choropleth joins:
- `GET /v1/boundaries?lat=&lng=` or `?point=lat,lng`
- `GET /v1/boundaries/{id}` (metadata, parent, country, licence)
- `GET /v1/boundaries/{id}/geojson` (GeoJSON Feature with stable `id`)

### Choropleth Join Example in `ts-maps`

```ts
const feature = await fetch('https://api.mapshq.org/v1/boundaries/mhq:bnd:de-be/geojson', {
  headers: { 'X-MapsHQ-Key': 'mapshq_sk_your_key' },
}).then(r => r.json())
// Join customer metric onto `feature.id` (`mhq:bnd:de-be`) and add as a GeoJSON source in ts-maps.
```

## Data Exports (`#185`)
Streaming CSV or JSON exports of `usage_by_day`, `usage_by_key`, `invoices`, or `batch_results` delivered via time-limited HMAC-signed URLs:
- `POST /v1/exports` (`{ type, format, month?, from?, to?, batch_id? }`)
- `GET /v1/exports/{id}` (returns expiring `download_url`)
- `GET /v1/exports/{id}/download?exp=&sig=`
