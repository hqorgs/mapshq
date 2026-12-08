# Tilequery latency

Measured 2026-12-08 with `buddy bench:tilequery --points 1800` (#168) on darwin/arm64, 11 cores, 1-minute load average 7.0 at the end of the run, against `https://tiles.wildloop.org/planet/20261206/{z}/{x}/{y}.pbf` (zoom 14): the same tiles Worker and planet archive `tiles.mapshq.org` is served by, whose DNS record did not exist yet (`--base https://tiles.wildloop.org`).

Times are server-side: `tilequery()`, everything `GET /v1/tilequery` does after parsing (the TileJSON is kept for its max-age), at random points in 9 areas about 2 km across: New York, Midtown; San Francisco, downtown; Oakland, Lake Merritt; Toronto, downtown; Mexico City, Centro; Paris, 1er; London, Westminster; Berlin, Mitte; Rural Iowa. Warm rows read 200 points per area and kind with `limit=50`, so every match is ranked.

## Verdict

- Warm (tiles decoded and kept in process), the gate of p95 under 150 ms: **PASS**, worst p95 15.35 ms.
- Uncached (every tile read from the Worker's edge cache and decoded, radius 50 m): p50 81.31 ms, p95 164.25 ms, p99 247.31 ms, from this machine; on the API box the edge is nearer.
- Decoded-tile cache: at most 102.1 MB for one area's tiles, of the 128 MB limit; 0 evictions during the warm runs.
- Failed requests: 0.

## Warm

| Query | p50 ms | p95 ms | p99 ms | max ms | features per answer |
|---|---|---|---|---|---|
| radius 0 | 0.43 | 1.06 | 1.35 | 1.98 | 1.5 |
| radius 50 m | 0.48 | 1.49 | 2.60 | 6.40 | 30.7 |
| radius 50 m, layers=transportation | 0.07 | 0.17 | 0.28 | 0.60 | 7.9 |
| radius 1000 m | 7.33 | 15.35 | 21.50 | 54.61 | 50.0 |

## Uncached

| Query | n | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|
| radius 50 m, tile cache emptied first | 90 | 81.31 | 164.25 | 247.31 | 247.31 |
