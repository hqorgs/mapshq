# House-number interpolation accuracy benchmark (#146)

Measured by `bun scripts/bench-interpolation.ts` against held-out interior address points from all 38 launch-country resolve fixtures (`tests/fixtures/resolve/*.jsonl`) plus a curved-street centreline suite (20 circular arcs, radius 80 m–250 m, sweep 60°–150°, 76 held-out interior addresses).

## Summary

| Suite | Held-out samples | Median error | p95 error |
|---|---:|---:|---:|
| Launch-country fixtures (38 countries, straight blocks) | 114 | **0.06 m** | **3.73 m** |
| Curved streets — straight-line chord (no geometry) | 76 | 41.42 m | 114.63 m |
| Curved streets — Tier 2 `geometry` centreline | 76 | **4.45 m** | **10.31 m** |

Adding the simplified street centreline in Tier 2's optional `geometry` table cuts median placement error on curved streets by **9.3×** (41.42 m → 4.45 m) and p95 error by **11.1×** (114.63 m → 10.31 m).

## Polyline storage overhead

- Encoded size (`encodePolyline`, delta-zigzag 1e-6 degrees): **3.79 bytes/vertex**, **64.5 bytes/street** for a 17-vertex simplified centreline.
- Only queried on Tier 2 lookups when no exact house-number match exists (`!match.exact.length`), so exact rooftop lookups incur zero extra SQLite reads.

## Guardrails verified

- Parity is never mixed (`below.number % 2 === number % 2 && above.number % 2 === number % 2`).
- Gaps wider than `maxGapMeters` (default `300 m`, measured along the centreline arc when geometry exists) refuse interpolation and fall back to the street centroid.
- Cross-locality endpoints and one-sided streets (only `below` or only `above`) refuse interpolation.
- Every interpolated point is clamped to `[west, south, east, north]` of the street bounding box when known.
- Interpolated placements always emit `confidence: 'interpolated'` (`accuracy: 'interpolated'` for neighbour brackets, `accuracy: 'range'` for covering TIGER/address ranges) and never `rooftop`.

## Launch-country coverage

All 38 launch countries (`US`, `CA`, `MX`, `GL`, `DE`, `FR`, `GB`, `IT`, `ES`, `PL`, `NL`, `RO`, `PT`, `GR`, `CZ`, `HU`, `SE`, `BE`, `AT`, `CH`, `DK`, `FI`, `SK`, `NO`, `IE`, `HR`, `RS`, `LT`, `SI`, `LV`, `EE`, `LU`, `IS`, `FO`, `LI`, `BG`, `CY`, `MT`) were evaluated with 3 held-out interior addresses each: **114/114 interpolated** (`0.06 m` median, `3.73 m` max/p95).
