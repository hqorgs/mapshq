# Routing, Matrix, Isochrone, Map Matching, Optimization & Elevation APIs

All routing endpoints require an API key with the `routing` scope (`X-MapsHQ-Key: mapshq_...`).
Routing responses carry OpenStreetMap ODbL attribution (`Routing data © OpenStreetMap contributors (ODbL 1.0)`),
and Elevation responses carry Copernicus WorldDEM-30 attribution (ADR 0006, ADR 0007).

## Endpoints

| Endpoint | Method | Meter | Summary |
|---|---|---|---|
| `/v1/directions` | `GET`, `POST` | `directions` (or `navigation` with `session_token`) | Driving, walking and cycling routes matching `ts-maps` `Route` & `RouteStep` (`#173`, `#180`) |
| `/v1/matrix` | `POST` | `matrix_elements` (`origins × destinations`) | Origin-by-destination duration & distance matrices matching `ts-maps` `MatrixResult`; unreachable pairs return `null` (`#174`) |
| `/v1/isochrone` | `GET` | `isochrone_contours` | Reachable area GeoJSON `FeatureCollection` + `ts-maps` `IsochronePolygon[]`, cached by rounded center/profile/contours (`#175`) |
| `/v1/match` | `POST` | `match` | Snap noisy GPS coordinate traces to roads, automatically splitting large gaps into multiple matchings (`#176`) |
| `/v1/optimize` | `POST` | `optimize_stops` | Single-vehicle stop ordering (exact Held-Karp `n ≤ 12`, deterministic 2-opt/or-opt up to 25 stops; multi-vehicle VRP is a planned follow-up) (`#177`) |
| `/v1/elevation` | `POST` | `elevation` | Point surface heights (`number | null`) or evenly resampled elevation profiles with cumulative ascent/descent (`#178`) |

## Elevation DEM Source & Accuracy

`/v1/elevation` samples **Copernicus DEM GLO-30** (~30 m horizontal posting, < 4 m vertical accuracy LE90) encoded as Terrarium raster-DEM tiles with bilinear interpolation. Because GLO-30 is a Digital Surface Model (DSM), reported heights represent surface elevation (including canopy/buildings where present) rather than bare-earth ground elevation. Points outside DEM coverage return `null`.

## Map Matching Response Shape

`POST /v1/match` returns `{ matchings, tracepoints, profile, attribution }`:

- `matchings[]`: each contiguous matched segment has `{ geometry, distance, duration, confidence, legs }`.
- `tracepoints[]`: one entry per input point (`{ location: [lng, lat], originalIndex, distanceMeters, name?, matchingsIndex, waypointIndex }`) or explicit `null` when unmatched.
