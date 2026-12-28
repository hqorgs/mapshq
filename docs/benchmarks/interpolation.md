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
- Gaps wider than `maxGapMeters` (default `300 m`, measured along the centreline arc when geometry exists) refuse interpolation and fall back to the street centroid. Two houses may be farther apart in the countries below, and only where no range covers the number.
- Cross-locality endpoints and one-sided streets (only `below` or only `above`) refuse interpolation. A number up to 12 beyond a known house answers the street at that house, as `street` and `nearest`.
- Every interpolated point is clamped to `[west, south, east, north]` of the street bounding box when known.
- Interpolated placements always emit `confidence: 'interpolated'` (`accuracy: 'interpolated'` for neighbour brackets, `accuracy: 'range'` for covering TIGER/address ranges) and never `rooftop`.

## How far apart two neighbours may be (#416)

Each house with a neighbour of the same parity on both sides was left out and estimated from them, on a straight
line: 51 million addresses of open registers, both neighbours with the same postcode, and 6.6 million houses known
only from businesses (Overture 2026-12-16.0). The share that came within 300 m of the real house, by the distance
between the neighbours:

| Country | Registers, 300 to 600 m | Businesses, 300 to 600 m | Allowed |
| --- | ---: | ---: | ---: |
| LU | 98.9% | | 600 m |
| EE | 98.6% | | 600 m |
| LV | 98.6% | | 600 m |
| NL | 97.6% | | 600 m |
| SE | | 96.8% | 1,000 m (90.6% from 600 to 1,000 m) |
| BE | 96.7% | | 600 m |
| FR | 96.5% | | 600 m |
| US | 95.8% | | 1,000 m (90.3% from 600 to 1,000 m) |
| PL | 95.8% | | 600 m |
| NO | 95.4% | | 600 m |
| FI | 95.3% | | 600 m |
| HU | | 94.9% | 600 m |
| CH | 94.6% | | 600 m |
| DE | 94.4% | | 600 m |
| GB | | 94.0% | 600 m |
| RS | 93.4% | | 600 m |
| LT | 93.2% | | 600 m |
| CA | 93.1% | | 600 m |
| CY | | 92.3% | 600 m |
| GR | | 92.0% | 600 m |
| DK | 91.8% | | 600 m |
| HR | 90.9% | | 600 m |
| IT | 90.9% | 91.2% | 600 m |
| PT | 90.5% | 88.1% | 300 m |
| IS | 89.9% | | 300 m |
| RO | | 89.4% | 300 m |
| BG | | 88.1% | 300 m |
| IE | | 85.9% | 300 m |
| SI | 83.3% | | 300 m |
| MX | 80.9% | 77.7% | 300 m |
| ES | 80.7% | 90.6% | 300 m |
| CZ | 76.3% | | 300 m |
| GL | 74.2% | | 300 m |
| AT | 70.2% | | 300 m |

Up to 300 m apart the share is 99.0% over all registers. A farther band is allowed from 90% on, in every
measurement of the country. Countries not in the table keep `MAPS_RESOLVE_MAX_GAP_METERS`, 300 m unless set. Ranges
keep it everywhere: they were not measured.

## Beyond the last house (#417)

A number with a known house on one side only is not estimated: nothing says how far the street goes on. The answer
stays at street level (`confidence: 'street'`), and its point is the nearest house on the same side of the street
(`accuracy: 'nearest'`) when that is at most 12 numbers away. Measured on the first and last houses of streets known
from businesses, the share within 300 m of the real house, by numbers away:

| Country | Nearest house, 2 / 4 to 6 / 8 to 12 | Middle of the street, 2 / 4 to 6 / 8 to 12 |
| --- | ---: | ---: |
| SE | 96.2 / 91.4 / 77.2% | 86.7 / 83.9 / 77.6% |
| HU | 92.7 / 89.0 / 82.8% | 79.9 / 76.7 / 74.0% |
| GB | 91.5 / 91.2 / 91.2% | 81.5 / 82.3 / 83.2% |
| GR | 91.1 / 89.6 / 87.2% | 78.7 / 77.0 / 73.7% |
| IT | 90.9 / 89.1 / 85.0% | 81.0 / 80.2 / 77.5% |
| ES | 90.3 / 87.9 / 84.5% | 82.7 / 81.4 / 79.6% |
| IE | 88.8 / 84.8 / 82.8% | 84.9 / 81.4 / 78.4% |
| PT | 88.2 / 88.1 / 85.9% | 83.7 / 83.1 / 81.4% |
| BG | 85.7 / 81.4 / 72.4% | 71.7 / 68.8 / 63.2% |
| RO | 85.6 / 82.4 / 76.0% | 71.2 / 70.3 / 66.8% |
| CY | 84.1 / 79.1 / 80.7% | 68.9 / 66.4 / 64.5% |
| MX | 70.9 / 70.1 / 69.7% | 58.1 / 58.4 / 57.7% |

## Launch-country coverage

All 38 launch countries (`US`, `CA`, `MX`, `GL`, `DE`, `FR`, `GB`, `IT`, `ES`, `PL`, `NL`, `RO`, `PT`, `GR`, `CZ`, `HU`, `SE`, `BE`, `AT`, `CH`, `DK`, `FI`, `SK`, `NO`, `IE`, `HR`, `RS`, `LT`, `SI`, `LV`, `EE`, `LU`, `IS`, `FO`, `LI`, `BG`, `CY`, `MT`) were evaluated with 3 held-out interior addresses each: **114/114 interpolated** (`0.06 m` median, `3.73 m` max/p95).
