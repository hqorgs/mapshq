# ADR 0001: Search architecture

- Status: accepted. Memory figures measured in B0 (#4), B1 (#5) and B5 (#8); latency (B2, #6) is still to be measured.
- Issue: #3

## Context

MapsHQ answers address typeahead for North America and Europe from one EC2 box with 8 GiB of RAM
(decision by Chris, 2026-12-06; the first plan was 16 GiB). Overture alone carries 324M address points for the launch countries (B0). Typesense keeps its
whole index in RAM and rebuilds it from disk on every start.

## Decision: two tiers

**Tier 1, Typesense, in RAM.** One document per street in a locality, plus places and postcode
areas.

- `streets`: `name`, `name_alt[]`, `locality[]`, `region[]`, `postcodes[]`, `country` (filter only,
  no facet), `location` (geopoint), `importance` (int32, default sort); display fields
  `d_street`, `d_locality`, `d_region`, `d_postcode` and `n_addr` stored with `index: false`. No
  facets, no infix. Token separators `- / ' . ,`.
- `places`: the same shape with `kind` (filterable) and `population` (stored, not indexed).
- All text is folded by the one normalizer (`app/Search/normalize.ts`, #31) at build and query time.

**Tier 2, read-only SQLite on disk.** `street(id INTEGER PRIMARY KEY, ..., hn BLOB)` where `hn` packs
the street's house numbers (number, suffix, units, coordinate delta, placement flag) sorted for
binary search; a full-postcode table (UK, CA, NL unit postcodes); a verification key index; quadkey
cells for reverse geocoding. Page cache only, read in workers off the event loop.

**Query flow.** Normalize, classify tokens, pick a country profile (#32, #47), build at most two
hypotheses (#48) and send them in one Typesense multi-search, probe Tier 2 for the top streets when
a house number was typed (#50), rerank on text score, number hit, distance and importance (#51),
format as ts-maps `GeocodingResult` (#52). Engines sit behind the `StreetIndex` interface and pass
its conformance suite (#14).

## Measurements

| | Value | Source |
|---|---|---|
| Launch addresses in Overture | 323,991,459 | B0 |
| Tier 1 street documents | 17.6M to 20.3M (incl. ~2.6M estimated for countries Overture lacks) | B0 |
| Typesense marginal memory per street document | 171 bytes worst (France), 150 (Germany) | B1 |
| Typesense first-import overhead | ~235 MB | B1 |
| **Tier 1 at the B0 upper bound** | **3.71 GB** | B1 |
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
| Bun main, api and worker (systemd limits) | 1.15 GB | 1.15 GB | 1.15 GB |
| Postgres and Redis (configured) | 0.35 GB | 0.35 GB | 0.8 GB |
| OS (estimate) | 0.35 GB | 0.35 GB | 0.4 GB |
| **Left for page cache (Tier 2, degraded-mode index)** | **~2.1 GB** | **~3.3 GB** | **~9.6 GB** |

The box reports about 8.2 GB usable of its 8 GiB; the 16 GiB box about 16.4 GB.

Tier 2 measures 2.4 to 2.8 GB (B5). Lookups stay under 1 ms p95 with at least 75% of it cached.

- **8 GiB (`m7g.large`) is the production size.** `config/cloud.ts` declares it and enforces each
  line of the budget with systemd limits (Typesense `memoryHigh` 4.4 GB, the Bun units 1.15 GB
  together, Postgres at 128 MB of shared buffers), so a service that outgrows its share is reclaimed
  instead of evicting Tier 2 from the page cache. The 16 GiB column stays as the fallback size.
- **Until the full release exists the box is mostly empty.** Tier 1 is measured at 150 to 171 bytes
  per street, so a first release of a few countries leaves several GB of page cache.
- **At the full B0 upper bound the margin is thin.** With about 2.1 GB of page cache, 74 to 88% of
  Tier 2 stays cached. B5 measured p95 around 0.6 to 0.8 ms at that level on a local SSD: under the
  1 ms target, without room to grow. B2 (#6) measures it on `m7g.large` with the store on gp3.
- **The lever that makes 8 GiB comfortable is the indexed geopoint.** B1 measured 110 bytes per
  street without it against 171 with it: 1.24 GB at the upper bound, which leaves about 3.3 GB of
  page cache, more than all of Tier 2. Typesense uses the geopoint for the proximity sort in
  `TypesenseStreetIndex` and for nearest-street lookups. Reverse lookups already have the Tier 2
  quadkey cells; the proximity sort needs a cheaper key (a coarse cell id to filter the near
  hypothesis on, with distance left to the reranker, which already weighs it). That change and its
  memory and quality measurement are tracked in #221. It lands before the full release is
  imported, not before the first deploy.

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
- **A tantivy or Lucene sidecar (or Photon).** Technically a good fit (memory-mapped, instant open),
  but a second runtime to own outside the Stacks ecosystem, against the project's rules.
- **Postgres with pg_trgm, or Nominatim.** Trigram search is poor for one- to three-letter prefixes,
  and Nominatim at this coverage wants 32 to 64 GB.
- **Meilisearch.** Disk-backed with instant restarts and already a Stacks driver; heavier index
  builds and unmeasured latency at 20M documents. It is the first fallback behind `StreetIndex`.
