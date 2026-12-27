# ADR 0001: Search architecture

- Status: accepted. Memory figures measured in B0 (#4), B1 (#5) and B5 (#8); latency (B2, #6) misses the 60 ms p95 on both machine types ([results](../benchmarks/b2.md)), so how short last words are answered is open again (#3). Since #343 production answers 95% of the load test within 53.0 ms in the API right after a deploy and 44.7 ms half an hour later, at 50 requests a second, with kept answers and no import running.
- Issue: #3

## Context

MapsHQ answers address typeahead for North America and Europe from one EC2 box with 8 GiB of RAM
(decision by Chris, 2026-12-06; the first plan was 16 GiB). Overture alone carries 324M address points for the launch countries (B0). Typesense keeps its
whole index in RAM and rebuilds it from disk on every start.

## Decision: two tiers

**Tier 1, Typesense, in RAM.** One document per street in a locality, plus places and postcode
areas.

- `streets`: `name`, `name_alt[]`, `locality[]`, `region[]`, `postcodes[]`, `country` (filter only,
  no facet), `cell` (int32 0.5° coarse grid cell for proximity filtering, #221), `town` (int32[], a hash of each of the street's
  own towns, to look for a street in the town typed, #273: the one shown, the city it is a district of, #324, and in the United States every one listed, #314), `importance` (int32,
  default sort); street coordinates (`lat`, `lng`) and display fields (`d_street`, `d_locality`,
  `d_region`, `d_postcode`, `d_names`, `n_addr`) are stored with `index: false`. Places and postcode
  areas keep `location` (geopoint). No facets, no infix. Token separators `- / ' . ,`.
- `places`: the same shape with `kind` (filterable) and `population` (stored, not indexed).
- All text is folded by the one normalizer (`app/Search/normalize.ts`, #31) at build and query time.

**Tier 2, read-only SQLite on disk.** `street(id INTEGER PRIMARY KEY, ..., hn BLOB)` where `hn` packs
the street's house numbers (number, suffix, units, coordinate delta, placement flag) sorted for
binary search; a full-postcode table (UK, CA, NL unit postcodes); a verification key index; quadkey
cells for reverse geocoding. Page cache only, read in workers off the event loop.

**Query flow.** Normalize, classify tokens, pick a country profile (#32, #47), build at most two
hypotheses (#48) and send them in one Typesense multi-search. In Estonia and Latvia, a query that
names no street sends up to four more searches in that same multi-search, for a house's name and its
village (#293). A second multi-search follows only when the first one shows that a town was typed and
its street is missing (#273, #285), or a town with the start of its region (#291). Then probe Tier 2
for the top streets when
a house number was typed (#50), rerank on text score, number hit, distance and importance (#51),
format as ts-maps `GeocodingResult` (#52). Engines sit behind the `StreetIndex` interface and pass
its conformance suite (#14).

## Measurements

| | Value | Source |
|---|---|---|
| Launch addresses in Overture | 323,991,459 | B0 |
| Tier 1 street documents | 17.6M to 20.3M (incl. ~2.6M estimated for countries Overture lacks) | B0 |
| Typesense marginal memory per street document | 171 bytes with geopoint, **~114 bytes** with `cell` int32 (#221: 110 B no-geopoint + 4 B int32) | B1 / #221 |
| Typesense first-import overhead | ~235 MB | B1 |
| **Tier 1 at the B0 upper bound** | **2.54 GB** with `cell` (#221; down from 3.71 GB with geopoint) | B1 / #221 |
| Import throughput | 28,000 to 42,000 documents/s | B1 |
| Tier 2 size per address | 8.63 bytes (France, 26M addresses, lossless round trip) | B5 |
| **Tier 2 for NA + EU** | **2.39 GB (Overture countries), 2.83 GB with the gap countries** | B5 |
| Tier 2 lookup p95, hot / cold | 0.041 ms / 1.47 ms | B5 |
| Event-loop stall, lookups in the worker pool | 2.33 ms (122 ms on the main thread) | B5 |

## Memory budget

| Component | 8 GiB box (`m7g.large`), production | 8 GiB without the geopoint (#221) | 16 GiB box (`m7g.xlarge`), fallback |
|---|---:|---:|---:|
| Typesense streets (measured) | 3.7 GB | 2.5 GB | 3.7 GB |
| Typesense places and base (estimate) | 0.5 GB | 0.5 GB | 0.5 GB |
| Bun main, api and worker (systemd limits) | 1.66 GB | 1.66 GB | 1.66 GB |
| Postgres and Redis (configured) | 0.35 GB | 0.35 GB | 0.8 GB |
| OS (estimate) | 0.35 GB | 0.35 GB | 0.4 GB |
| **Left for page cache (Tier 2, degraded-mode index)** | **~1.6 GB** | **~2.8 GB** | **~9.1 GB** |

The box reports about 8.2 GB usable of its 8 GiB; the 16 GiB box about 16.4 GB.

Tier 2 measures 2.4 to 2.8 GB (B5). Lookups stay under 1 ms p95 with at least 75% of it cached.

- **8 GiB (`m7g.large`) is the production size.** `config/cloud.ts` declares it and enforces each
  line of the budget with systemd limits (Typesense `memoryHigh` 4.4 GB, the Bun units 1.66 GB
  together, Postgres at 128 MB of shared buffers), so a service that outgrows its share is reclaimed
  instead of evicting Tier 2 from the page cache. The 16 GiB column stays as the fallback size.
- **Until the full release exists the box is mostly empty.** Tier 1 is measured at 150 to 171 bytes
  per street, so a first release of a few countries leaves several GB of page cache.
- **At the full B0 upper bound the margin is thin.** With about 1.6 GB of page cache, 57 to 67% of
  Tier 2 stays cached. B5 measured p95 around 0.6 to 0.8 ms at that level on a local SSD: under the
  1 ms target, without room to grow. B2 (#6) measures it on `m7g.large` with the store on gp3.
- **The indexed geopoint is replaced on street documents (#221).** B1 measured 110 bytes per
  street without `location` against 171 with it; adding an `int32` 0.5° coarse `cell` field (+4 B)
  and storing `lat`/`lng` unindexed (`index: false`) brings Tier 1 at the B0 upper bound down to
  **~2.54 GB** (under the 2.6 GB target), leaving **~2.8 GB** of page cache on the 8 GiB box, more
  than all of Tier 2. `TypesenseStreetIndex` pairs each proximity query with a 3×3 `cell` filter
  sub-query and lets the reranker score exact haversine distance; address-level reverse geocoding
  reads Tier 2's zoom-16 quadkey cell tables directly (#140, #275).
  The +4 B left out the sort index Typesense gives every number: on 4 million made-up streets
  `cell` took 24 B with it and 4 B with `sort: false` (Typesense 30.2, linux/amd64, 2026-12-25).
  It is off for `cell` and for `town` (+4 B a town, #273), so a street takes 16 B less than before both.
  `buddy bench:index-ram` exposes the `coarse-cell` variant to re-verify on full country imports.

## Points of interest (#145)

Overture places are a third kind of Tier 1 document (`kind: poi`), built per release by
`BuildPoisJob` and off until `MAPS_POI_ENABLED` (docs/api/pois.md). They share the street
collection's schema: an indexed `location` geopoint, the public `categories` (#151) indexed for
filtering, and Overture's category, name and address stored unindexed.

| | Value | Source |
|---|---|---|
| Typesense marginal memory per POI document | **214 to 223 bytes** (France and California, 1M documents each) | docs/benchmarks/poi.md |
| Candidates in the launch countries (open, named, categorized, confidence 0.6 or more) | 33.4M | docs/benchmarks/poi.md |
| Budget: page cache left once Tier 2 is fully cached (config/cloud.ts: ~3.8 GB less 2.83 GB) | 0.97 GB | |
| **A release keeps at most** (`config.mapshq.poi.maxDocuments`, the most important first) | **4,000,000 documents** (3.88M for 2026-11-18.0, ties at the cut-off left out), **~0.87 GB** | |

- Points of interest may only take memory Typesense's systemd limit allows, so `memoryHigh` and
  `memoryMax` in config/cloud.ts grow by about 0.9 GB in the same change that turns
  `MAPS_POI_ENABLED` on. Tier 2 then stays fully cached.
- Every candidate (33.4M, ~7.5 GB) fits only the 16 GiB box's page cache; that is the path to
  long-tail coverage, by raising `maxDocuments` there.

## Decision rule

Tier 1 extrapolated to at most 7.5 GB passes (measured: 3.71 GB, **pass**). 7.5 to 10 GB would
apply the levers measured in B1 (drop the geopoint saves about 35%, drop `name_alt` or `postcodes`
saves 2 to 6%). Above 10 GB reopens the engine choice, with Meilisearch first, behind `StreetIndex`.

## Rejected alternatives

- **One Typesense document per address.** 324M documents: tens of GB of RAM and a cold start of
  hours, which no single box can serve with acceptable restarts.
- **SQLite FTS5 for everything.** No typo tolerance and no top-k with proximity; very common prefixes
  match millions of rows. Kept as the degraded-mode index (ADR 0002), where those limits are
  acceptable for a short window.
  Reopened by [#224](https://github.com/hqorgs/mapshq/issues/224): `SqliteStreetIndex` now corrects
  typos, ranks by proximity and passes the same engine contract as Typesense. Production still runs
  Typesense, and changing that is a decision for a new ADR.
- **A tantivy or Lucene sidecar (or Photon).** Technically a good fit (memory-mapped, instant open),
  but a second runtime to own outside the Stacks ecosystem, against the project's rules.
- **Postgres with pg_trgm, or Nominatim.** Trigram search is poor for one- to three-letter prefixes,
  and Nominatim at this coverage wants 32 to 64 GB.
- **Meilisearch.** Disk-backed with instant restarts and already a Stacks driver; heavier index
  builds and unmeasured latency at 20M documents. It is the first fallback behind `StreetIndex`.
