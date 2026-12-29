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

## Real addresses, by country (#441)

The positions of 10,880 businesses (Overture places 2026-12-16.0, the sample of [recall.md](recall.md)), asked of
`/v1/reverse` on trial build 2026-12-16.17 with the search code of 29 December 2026 (`ae81fefa`). The build is not
published. A position is where the business says it is, often inside its building or at an entrance on another
street, so no service gets every one. `buddy bench:recall` runs it.

| Country | Asked | First answer is the house | The house is among five | First answer is on the street | Right town or postcode | On the street, where the open data has the house |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| BG | 300 | 41.7% | 51.7% | 64.7% | 97.0% | n/a |
| GR | 300 | 36.0% | 57.0% | 65.3% | 88.0% | n/a |
| IE | 300 | 23.0% | 35.0% | 67.3% | 93.3% | n/a |
| RO | 300 | 32.3% | 43.7% | 67.3% | 94.3% | n/a |
| MX | 300 | 28.7% | 52.0% | 70.3% | 96.0% | 86.7% |
| PT | 300 | 23.0% | 35.7% | 72.7% | 94.3% | 85.4% |
| SE | 300 | 52.3% | 58.3% | 75.3% | 93.3% | n/a |
| GB | 300 | 28.0% | 45.7% | 76.7% | 94.3% | n/a |
| HU | 300 | 42.0% | 51.3% | 77.0% | 97.0% | n/a |
| IT | 300 | 44.7% | 63.7% | 79.0% | 97.7% | 88.8% |
| RS | 300 | 50.0% | 73.3% | 80.0% | 95.0% | 86.7% |
| EE | 300 | 67.7% | 86.3% | 80.7% | 100.0% | 82.4% |
| FI | 300 | 67.7% | 85.3% | 81.7% | 99.0% | 84.2% |
| SK | 300 | 61.0% | 78.7% | 82.0% | 97.3% | 86.9% |
| ES | 300 | 59.3% | 77.3% | 83.7% | 99.7% | 88.3% |
| CA | 300 | 39.0% | 59.7% | 84.3% | 96.0% | 91.7% |
| HR | 300 | 62.3% | 78.3% | 87.3% | 98.7% | 90.8% |
| FR | 300 | 68.7% | 83.7% | 88.0% | 99.3% | 92.0% |
| US | 1500 | 59.9% | 74.1% | 88.2% | 98.8% | 93.5% |
| IS | 111 | 66.7% | 81.1% | 88.3% | 97.3% | 94.6% |
| NO | 300 | 76.0% | 83.7% | 89.0% | 98.3% | 92.8% |
| PL | 300 | 73.7% | 85.3% | 89.7% | 99.3% | 91.8% |
| SI | 300 | 78.0% | 88.3% | 90.0% | 99.3% | 93.3% |
| LU | 269 | 68.8% | 85.5% | 90.3% | 98.9% | 92.7% |
| AT | 300 | 76.7% | 90.3% | 91.0% | 99.7% | 93.7% |
| DE | 300 | 74.3% | 83.7% | 91.0% | 99.0% | 94.2% |
| LV | 300 | 78.0% | 85.3% | 91.3% | 99.3% | 96.3% |
| CZ | 300 | 76.0% | 86.0% | 91.7% | 99.7% | 95.2% |
| LT | 300 | 76.7% | 88.3% | 92.7% | 99.0% | 95.1% |
| CH | 300 | 81.3% | 95.0% | 93.7% | 99.7% | 95.2% |
| BE | 300 | 72.0% | 88.7% | 94.7% | 100.0% | 97.1% |
| NL | 300 | 77.7% | 88.7% | 95.0% | 100.0% | 95.6% |
| DK | 300 | 85.0% | 93.3% | 95.3% | 99.3% | 97.6% |
| All | 10880 | 59.0% | 73.1% | 83.9% | 97.7% | 92.2% |

**The right town or postcode is answered for 97.7%, the right street for 83.9%.** Where the open data has the house,
the street is right for 92.2%.

Bulgaria, Greece, Ireland and Romania have the fewest right streets. No open register of their countries lists every
house, so the nearest house known is often around the corner. Three kinds of misses were seen in a sample of 16 each:

- The house is known and found by its address, but the business's pin stands nearer to a house of another street.
- The house is not in the data, and the answer is the nearest one that is.
- The right street under another spelling that the data holds as a street of its own: `Bulevard 25th September` beside
  `Булевард 25-ти септември` in Dobrich, `St Assam's Park` beside `St Assams Park` in Dublin.
