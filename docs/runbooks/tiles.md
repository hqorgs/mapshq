# Runbook: Map tile freshness and build-failure alerts (#170)

## What this alert means

`CheckTileFreshnessJob` runs hourly (`app/Scheduler.ts`) and inspects `https://tiles.mapshq.org/tiles.json`, low- and high-zoom sample tiles, and the weekly planet build status record (`stacksjs/wildloop`).

- **Degraded (`planet age > 8 days`)**: The weekly planet build has not refreshed `tiles.mapshq.org` on schedule. Existing tiles continue serving normally from R2; map data is stale.
- **Failed (`TileJSON unreachable/malformed`, `missing vector layer`, `empty sample tile`, or `buildStatus: failed`)**: Either the tiles Worker/R2 origin is impaired or the latest planet build failed.

## Ownership

- **Tile build & Worker deployment**: `stacksjs/wildloop` (weekly planet build pipeline writing to R2 and serving both `tiles.wildloop.org` and `tiles.mapshq.org`).
- **MapsHQ consumer monitoring**: `app/Tiles/freshness.ts`, `TileHealthCheck` history table, StatusHQ tile component.

## Triage steps

1. Check the latest rows of `tile_health_checks` in the admin dashboard to see the exact `reason`, `planet_date`, `low_zoom_bytes`, `high_zoom_bytes`, and `build_status`.
2. Curl TileJSON directly:
   ```bash
   curl -s 'https://tiles.mapshq.org/tiles.json' | jq '{name, planet_date, tiles, layers: [.vector_layers[].id]}'
   ```
3. If `build_status` is `failed` or `planet_date` is stale, inspect the weekly build logs in `stacksjs/wildloop` and trigger a manual rebuild. Do **not** modify or copy the R2 bucket from MapsHQ.
4. Confirm recovery: once a fresh planet build completes, the next hourly `CheckTileFreshnessJob` run records `status: 'ok'` and `alert_state: 'cleared'`, automatically resolving the StatusHQ alert.

## Customer communication

- For **degraded (stale planet)** with tiles still serving: post a minor notice on `status.mapshq.org` noting map updates are delayed while live tiles remain online.
- For **failed (unreachable/empty tiles)**: open a StatusHQ incident on the `Tiles` component and notify affected Business/Enterprise contacts once ETA is known.
