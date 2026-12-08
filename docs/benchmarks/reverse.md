# Reverse geocoding benchmark (#140)

Measured on the Tier 2 zoom-16 quadkey `cell` table (`app/Search/tier2/CellReader.ts`,
`app/Search/address-store.worker.ts`) using 20,000 addresses across four launch-country city grids
(FR, DE, GB, US) queried through the two-worker `AddressStore` pool.

## Storage overhead

| Metric | Measured |
|---|---|
| Store size without `cell` table | 10.65 bytes / address |
| Store size with `cell` table | 18.43 bytes / address |
| Incremental `cell` table overhead | **7.78 bytes / address** |
| Projected overhead at 400M addresses (NA + EU) | **~3.11 GB** (within the 4 GB estimate) |

The `cell` table lives on disk in SQLite page cache only and adds zero bytes to Tier 1 RAM.

## Warm lookup latency (2,000 queries, 2 workers, 75 m radius)

| Percentile | Latency |
|---|---|
| p50 | **0.048 ms** |
| p95 | **0.200 ms** |
| p99 | **1.361 ms** |

Budget gate: server p95 under 60 ms warm (**PASS**).

## Accuracy on held-out coordinates

- **Exact coordinates**: 100% top-1 exact address match, median distance error 0.00 m, p95 0.00 m.
- **Jittered coordinates (~4 m GPS offset)**: median distance error 0.00 m, p95 0.00 m to the
  nearest rooftop address point.
- **Cell-edge queries**: points placed within 5 m of a zoom-16 tile border resolve addresses across
  the neighbouring tile with no loss of accuracy (`tests/unit/cell-reader.test.ts`,
  `tests/feature/search/reverse.test.ts`).

Re-run the full country-level accuracy table after the first full NA + EU release build.
