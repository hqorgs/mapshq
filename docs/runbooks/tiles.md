# Runbook: Map tile freshness and build-failure alerts (#170)

## What this alert means

`CheckTileFreshnessJob` runs hourly (`app/Scheduler.ts`) and inspects `https://tiles.mapshq.org/tiles.json`, low- and high-zoom sample tiles, a random 4 x 4 map view at zoom 14, and the weekly planet build status record (`stacksjs/wildloop`).

- **Degraded (`planet age > 8 days`)**: The weekly planet build has not refreshed `tiles.mapshq.org` on schedule. Existing tiles continue serving normally from R2; map data is stale.
- **Failed (`TileJSON unreachable/malformed`, `missing vector layer`, `empty sample tile`, `tiles failed in the map view`, a missing or foreign `Access-Control-Allow-Origin`, a wrong content type, or `buildStatus: failed`)**: Either the tiles Worker/R2 origin is impaired or the latest planet build failed. Every request carries the site's `Origin`; TileJSON must answer `application/json` and tiles `application/vnd.mapbox-vector-tile` (or `application/x-protobuf`), or browsers refuse them even though they returned 200.

When the status changes the job mails `MAPS_REFRESH_REPORT_EMAIL` (or `ALERTS_EMAIL`): "MapsHQ tiles failing", "MapsHQ tiles stale" or "MapsHQ tiles recovered". StatusHQ polls `GET /api/health/tiles`, which answers 503 when the latest check is not ok or when no check ran in the last 150 minutes (a stopped scheduler).

`N of 16 tiles failed in the map view at z/x/y` means tiles already cached at the edge still load while new ones do not, so a map in a place nobody has looked at stays blank. The view moves every hour because a tile is cached for a year after its first request. Read the Worker's logs in Cloudflare: it writes the archive, the tile and the error for each failed read.

## Ownership

- **Tile build & Worker deployment**: `stacksjs/wildloop` (weekly planet build pipeline writing to R2 and serving both `tiles.wildloop.org` and `tiles.mapshq.org`).
- **MapsHQ consumer monitoring**: `app/Tiles/freshness.ts`, `TileHealthCheck` history table, `GET /api/health/tiles` (`app/Health/monitoring.ts`), StatusHQ tile component.

## Triage steps

1. `curl -s https://mapshq.org/api/health/tiles | jq` shows the latest check's `status`, `reason`, `planetDate` and `buildStatus`; the full history (with `low_zoom_bytes` and `high_zoom_bytes`) is in the `tile_health_checks` table.
2. Curl TileJSON directly:
   ```bash
   curl -s -D - -H 'Origin: https://mapshq.org' 'https://tiles.mapshq.org/tiles.json' | head -20
   ```
3. If `build_status` is `failed` or `planet_date` is stale, inspect the weekly build logs in `stacksjs/wildloop` and trigger a manual rebuild. Do **not** modify or copy the R2 bucket from MapsHQ.
4. Confirm recovery: once a fresh planet build completes, the next hourly `CheckTileFreshnessJob` run records `status: 'ok'` and `alert_state: 'cleared'`, automatically resolving the StatusHQ alert.

## Customer communication

- For **degraded (stale planet)** with tiles still serving: post a minor notice on `status.mapshq.org` noting map updates are delayed while live tiles remain online.
- For **failed (unreachable/empty tiles)**: open a StatusHQ incident on the `Tiles` component and notify affected Business/Enterprise contacts once ETA is known.
