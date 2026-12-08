# IP geolocation lookups

Measured 2026-12-08 with `buddy bench:ip --lookups 200000` (#157) on darwin/arm64, 11 cores, against release `202612-20261201` (153 MB, built 2026-12-08T03:34:31.097Z).

Times are `IpLookup.lookup`, both layers (location and network), which is all `GET /v1/ip` does after parsing the address. IPv4 addresses are uniform over the public space; IPv6 addresses are random offsets from random ranges in the database, since nearly all of 2000::/3 is unallocated. The page cache was warmed with 20,000 other addresses first.

## Latency

| Family | n | mean µs | p50 µs | p95 µs | p99 µs | max µs |
|---|---|---|---|---|---|---|
| IPv4 | 200000 | 25.5 | 22.8 | 30.8 | 90.0 | 6627.3 |
| IPv6 | 200000 | 29.2 | 25.9 | 34.5 | 105.0 | 1722.3 |

## Coverage of the sample

| Family | located | at a city | with an AS |
|---|---|---|---|
| IPv4 | 100.0% | 100.0% | 95.2% |
| IPv6 | 100.0% | 100.0% | 97.2% |

## The database

From the build report (`meta.stats`). For IPv4, `lead` and `fill` count addresses; for IPv6 they count ranges. `fill` is what DB-IP Lite added where the IP2Location LITE dataset had no city (location) or no AS (network).

| Table | rows | lead | fill | fill added a city |
|---|---|---|---|---|
| location4 | 2,946,383 | 3,688,920,411 | 13,338,021 | 13,338,021 |
| network4 | 478,068 | 3,516,449,056 | 4,979,456 |  |
| location6 | 3,254,018 | 3,114,501 | 139,514 | 139,514 |
| network6 | 186,139 | 123,678 | 228 |  |

Sources: ip2location-lite-db11 2026-12-01, ip2location-lite-asn 2026-12-01, dbip-city-lite 2026-12, dbip-asn-lite 2026-12.
