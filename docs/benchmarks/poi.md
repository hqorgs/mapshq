# Benchmark: points of interest (#145)

Overture release `2026-11-18.0`, places theme (schema v2), measured 2026-12-08 with `buddy bench:poi` on Typesense 30.2, darwin/arm64 (bytes per document are an engine property and carry over to the arm64 box, as in B1).

## Decision

- Marginal memory per point-of-interest document, stored as `TypesenseStreetIndex` stores it (indexed geopoint and public categories, Overture's category stored unindexed): **223 bytes** in the worst sample, 219 weighted. That is **223 MB per million documents**.
- Budget on the production box: the page cache Tier 2 does not need, 3.80 GB of page cache less 2.83 GB of Tier 2 (ADR 0001, config/cloud.ts), so **0.97 GB**, about 4,341,749 documents at the measured rate.
- Candidates in the launch countries (open or no status, categorized, confidence at least 0.6): **33,403,196** by address country, and up to 1,383 more with no address country inside the boxes read, which the build places by their point.
- **Ships on the production box**: the release keeps at most the 3,880,832 most important (`config.mapshq.poi.maxDocuments` 4,000,000, importance at least 395,522), at most **0.87 GB** of Typesense memory. Typesense's systemd limit must grow by that much when `MAPS_POI_ENABLED` is turned on (config/cloud.ts, `memoryHigh` and `memoryMax`); Tier 2 stays fully cached.
- Every candidate on the 16 GiB box: up to 33,404,579 documents, 7.46 GB, against its ~9.6 GB of page cache.

## Places by launch country

Read from the bucket inside the North America and Europe boxes: 58,744,021 places, 53,113,615 with a launch country as their address country, 2,839 with no address country (the build places those by their point).

| Country | Places | Open or no status | Kept at confidence 0.6 | Share |
|---|---:|---:|---:|---:|
| AT | 596,271 | 573,284 | 308,202 | 51.7% |
| BE | 823,091 | 782,131 | 422,727 | 51.4% |
| CA | 1,662,000 | 1,661,644 | 1,233,136 | 74.2% |
| CH | 748,505 | 708,933 | 345,140 | 46.1% |
| CZ | 382,721 | 382,689 | 254,875 | 66.6% |
| DE | 5,070,841 | 4,863,410 | 2,701,117 | 53.3% |
| DK | 434,143 | 409,648 | 234,553 | 54.0% |
| EE | 53,186 | 53,093 | 31,535 | 59.3% |
| ES | 2,680,519 | 2,554,564 | 1,416,001 | 52.8% |
| FI | 332,068 | 316,768 | 183,673 | 55.3% |
| FO | 2,308 | 2,308 | 1,302 | 56.4% |
| FR | 3,924,048 | 3,708,123 | 1,883,687 | 48.0% |
| GB | 4,449,833 | 4,280,511 | 2,774,241 | 62.3% |
| GL | 1,052 | 1,051 | 771 | 73.3% |
| GR | 462,724 | 462,629 | 324,590 | 70.1% |
| HR | 152,550 | 152,332 | 90,717 | 59.5% |
| HU | 338,255 | 338,042 | 221,908 | 65.6% |
| IE | 161,257 | 161,205 | 114,201 | 70.8% |
| IS | 21,255 | 21,223 | 11,487 | 54.0% |
| IT | 3,915,558 | 3,785,099 | 2,187,985 | 55.9% |
| LI | 2,454 | 2,454 | 1,599 | 65.2% |
| LT | 78,195 | 78,160 | 42,114 | 53.9% |
| LU | 27,050 | 26,910 | 18,329 | 67.8% |
| LV | 65,175 | 65,149 | 40,577 | 62.3% |
| MX | 3,270,583 | 3,270,553 | 1,532,653 | 46.9% |
| NL | 1,358,366 | 1,280,984 | 621,103 | 45.7% |
| NO | 379,249 | 358,592 | 212,003 | 55.9% |
| PL | 1,181,645 | 1,180,236 | 733,901 | 62.1% |
| PT | 419,418 | 419,136 | 276,044 | 65.8% |
| RO | 360,903 | 360,569 | 218,007 | 60.4% |
| RS | 115,433 | 115,427 | 61,715 | 53.5% |
| SE | 635,025 | 607,639 | 412,743 | 65.0% |
| SI | 62,202 | 62,167 | 36,530 | 58.7% |
| SK | 139,652 | 139,630 | 75,910 | 54.4% |
| US | 18,806,080 | 18,339,188 | 14,378,120 | 76.5% |

## Kept places by top-level category (confidence 0.6)

| Category | Places | Share |
|---|---:|---:|
| services_and_business | 9,616,974 | 28.8% |
| shopping | 5,652,997 | 16.9% |
| food_and_drink | 3,983,863 | 11.9% |
| health_care | 2,523,405 | 7.6% |
| lifestyle_services | 2,215,711 | 6.6% |
| travel_and_transportation | 1,966,303 | 5.9% |
| sports_and_recreation | 1,556,255 | 4.7% |
| cultural_and_historic | 1,222,065 | 3.7% |
| community_and_government | 1,218,359 | 3.6% |
| education | 1,195,238 | 3.6% |
| lodging | 1,070,216 | 3.2% |
| arts_and_entertainment | 715,361 | 2.1% |
| geographic_entities | 466,447 | 1.4% |
| building_or_construction_service | 1 | 0.0% |
| restaurant | 1 | 0.0% |

## Confidence (launch countries, every status)

| Confidence | Places | Share |
|---|---:|---:|
| 1.0 to 1.1 | 76,641 | 0.1% |
| 0.9 to 1.0 | 20,749,972 | 39.1% |
| 0.8 to 0.9 | 5,620,318 | 10.6% |
| 0.7 to 0.8 | 5,353,165 | 10.1% |
| 0.6 to 0.7 | 3,108,850 | 5.9% |
| 0.5 to 0.6 | 11,565,794 | 21.8% |
| 0.4 to 0.5 | 1,636,509 | 3.1% |
| 0.3 to 0.4 | 1,731,479 | 3.3% |
| 0.2 to 0.3 | 2,056,893 | 3.9% |
| 0.1 to 0.2 | 770,321 | 1.5% |
| 0.0 to 0.1 | 443,673 | 0.8% |

## Cut-offs

| Lowest confidence kept | Documents | Typesense memory | Within 0.97 GB |
|---:|---:|---:|---|
| 0.0 | 49,853,704 | 11.14 GB | no |
| 0.5 | 43,837,153 | 9.79 GB | no |
| 0.6 | 33,403,196 | 7.46 GB | no |
| 0.7 | 30,620,028 | 6.84 GB | no |
| 0.8 | 25,390,067 | 5.67 GB | no |
| 0.9 | 20,308,450 | 4.54 GB | no |

The build applies the confidence cut-off first, then keeps the most important documents up to `maxDocuments` (app/Jobs/BuildPoisJob.ts). Importance here is computed from each group's lower confidence bound, so it is never overstated.

## Samples

Documents are built by `toPoiDocument` with no confidence cut-off and imported into the real collection schema (`STREET_COLLECTION_SCHEMA`). Memory is `typesense_memory_active_bytes` after 0, 25, 50, 75 and 100% of the sample; the slope is fitted over the readings after the first.

| Sample | Documents | Active memory at each quarter | Marginal bytes per document | Fixed overhead | Import docs/s |
|---|---:|---|---:|---:|---:|
| France | 1,000,000 | 56 MB / 230 MB / 285 MB / 342 MB / 389 MB | 214 | 177 MB | 11,123 |
| California | 1,000,000 | 56 MB / 228 MB / 283 MB / 344 MB / 394 MB | 223 | 173 MB | 12,212 |

## Reproduce

```bash
./buddy bench:poi --release 2026-11-18.0 --count --extract --measure
```
