# Address pipeline: staging to Tier 1 documents

The build steps one country goes through, in order, with where each one's rules live. Every step
writes into the build's working directory (`config.mapshq.build.dir`, default `storage/maps/builds`,
one directory per release), records its state per country in `IndexBuild.steps`, skips a country it
has already finished, and deletes its intermediate files as soon as the next query has read them.

```sh
buddy maps:build --countries FR                  # every step
buddy maps:build --countries FR --only stage     # one step: stage, conflate, cluster, postcodes, timezones, boundaries, pois
```

| Step | Job | Reads | Writes | Rules |
|---|---|---|---|---|
| Stage (#21, #22) | `StageSourceJob` | a source release | `stage/country=CC/<mapping>.parquet` | [staging-schema.md](staging-schema.md) |
| Conflate (#33) | `ConflateCountryJob` | `stage/country=CC/*.parquet` | `conflate/country=CC/addresses.parquet`, `street-keys.parquet` | `app/Data/Conflation.ts`, `app/Data/SourcePriority.ts` |
| Cluster (#34) | `ClusterStreetsJob` | the conflated addresses | `cluster/country=CC/streets.jsonl.zst`, `addresses/country=CC.parquet` (Tier 2 input), `streets/streets-<shard>.jsonl.zst` | `app/Data/Clustering.ts`, `app/Data/StreetDocument.ts`, `app/Data/Importance.ts` |
| Tier 2 store (#35) | `BuildAddressStoreJob` | `addresses/country=CC.parquet` | `addr-<shard>.sqlite` | [tier2-format.md](tier2-format.md) |

Three steps cover the whole release rather than one country, and run after the per-country steps:

| Step | Job | Reads | Writes | Rules |
|---|---|---|---|---|
| Timezones (#154) | `BuildTimezoneIndexJob` | Timezone Boundary Builder, downloaded once into `sources/timezones` | `timezones.sqlite` | [../api/timezone.md](../api/timezone.md), `app/Data/Timezones.ts` |
| Boundaries (#155) | `BuildBoundaryIndexJob` | Overture divisions for the build's countries, staged once into `sources/boundaries` | `boundaries.sqlite` | [../api/boundaries.md](../api/boundaries.md), `app/Data/Boundaries.ts` |
| Points of interest (#145) | `BuildPoisJob` | the Overture places theme for the build's countries, read column by column from the release bucket | `pois/pois.jsonl.zst`, `pois/pois.report.json` | [../api/pois.md](../api/pois.md), `app/Data/Pois.ts`, [../benchmarks/poi.md](../benchmarks/poi.md) |

The points-of-interest step scans the whole places theme, so it runs only while
`config.mapshq.poi.enabled` is set, or when named (`--only pois`, or `buddy maps:pois` with its own
`--min-confidence` and `--max-documents`). It keeps open, named, categorized places at or above
`poi.minConfidence`, scores them (`poiImportance`), and keeps the `poi.maxDocuments` most important.
The output is sorted by id, so two builds of one release are byte-identical.

Once a release is assembled, its manifest, the release gate and publication to the artifacts
bucket are described in [releases.md](releases.md).

## Conflation

- **Street id.** `COUNTRY|region|locality|street`, each part folded by `foldText`, hashed with
  XXH64 to 63 bits (`app/Data/StreetKey.ts`). The key is built in Bun, never in SQL, so build and
  API fold alike. Locality is the staged locality, or the postal city when a source has none.
  The same inputs always give the same ids, and an unchanged street keeps its id across source
  releases because nothing but its own name and place enters the key.
- **Duplicates.** Same `(cut, country, postcode or folded locality, folded street, number, unit)`
  and within 75 m of the group's best row: one address. The best row is chosen by placement class
  (rooftop or entrance, unknown, parcel, range), then provider rank (national register and
  Overture, NAD, OpenAddresses, TIGER, GeoNames, OSM), then slug and record id.
- **Ambiguous.** Same key, farther than 75 m: both kept, both flagged.
- **Separate layers.** A provider in `SEPARATE_PROVIDERS` (the OSM gap layer, licence row S31)
  is its own cut: deduplicated only against itself, never merged with anything else.
- **Collisions.** Every conflated and clustered country's ids are checked together; two keys on
  one id fail the build.
- **Report.** `conflate/country=CC/report.json`: rows in, duplicates removed, duplicate rate,
  ambiguous rows, duplicates per (kept source, removed source).

## Clustering

- One document per street key. Points are binned into 1.5 km cells; cells that touch, diagonals
  included, form one cluster, so separate clusters are always more than one empty cell apart.
  The largest cluster keeps the street id, every other one takes the id of `key#cx:cy` (its
  lowest cell), and the Tier 2 input uses the same ids.
- Villages addressed by number only (empty street) become one document named after the village.
- `n_addr` counts points with a house number, the ones Tier 2 stores.
- Shards: `na-us`, `na-other`, `eu-west`, `eu-central`, `eu-north`, `eu-south`
  (`SHARDS` in `app/Data/Clustering.ts`). A shard is its countries' zstd files concatenated in
  country order; its content hash is the SHA-256 over the countries' uncompressed content hashes,
  so an unchanged shard keeps its hash, and fixed-size zstd frames keep its bytes identical too.
- Counts per country go to `CountryCoverage`, shards to `BuildArtifact` with their content hash.

## Importance

Formula version 1, documented at the top of `app/Data/Importance.ts`: capped-log address count,
locality size and road class for streets, population and admin level for places, scaled to an
integer in `[0, 1000000]`. A formula change bumps `IMPORTANCE_VERSION`, which the shard manifests
record.
