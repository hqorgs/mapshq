# Regional PMTiles extracts (`POST /v1/extracts`, #171)

Download standalone regional PMTiles basemap archives for offline apps and self-hosted deployments. Every tile in an extract is byte-identical to the live MapsHQ planet archive, with attribution and build date embedded in the PMTiles metadata.

## Requesting an extract

```bash
curl -X POST https://api.mapshq.org/v1/extracts \
  -H "X-MapsHQ-Key: $MAPSHQ_SECRET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"region":"LU","minzoom":0,"maxzoom":12}'
```

Or specify a custom bounding box (`bbox: [west, south, east, north]`):

```bash
curl -X POST https://api.mapshq.org/v1/extracts \
  -H "X-MapsHQ-Key: $MAPSHQ_SECRET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"bbox":[-122.35,37.75,-122.20,37.85],"minzoom":0,"maxzoom":14}'
```

Poll `GET /v1/extracts/{id}` until `status === "ready"`, then download from `download_url` (a signed, time-limited URL valid for `config.mapshq.extracts.retentionDays` days).

## Serving and offline use with `ts-maps`

### Self-hosted tile server (`ts-maps/server`)

```ts
import { createTileServer, FileSource } from 'ts-maps/server'

const server = createTileServer({ source: new FileSource('./lu-z12.pmtiles') })
Bun.serve({ port: 8080, fetch: server.fetch })
```

### Offline browser / mobile client (`ts-maps`)

```ts
import { pmtilesSourceUrl, styles } from 'ts-maps'

const style = styles.light({
  tilesUrl: pmtilesSourceUrl('/assets/lu-z12.pmtiles'),
})
```

## Licence notice

Basemap vector tiles are derived from OpenStreetMap data (**ODbL 1.0**). Applications displaying tiles from downloaded extracts must retain the `© OpenStreetMap contributors` attribution embedded in the archive metadata.
