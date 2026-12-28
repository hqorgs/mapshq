# Releases: manifest, gate and publication

A release is what the build hands to the serving box: one flat directory of artifacts, described by a manifest, checked by the release gate, and published to the artifacts bucket with a `latest.json` pointer. The code is in `app/Data/Manifest.ts` (#39), `app/Data/Gate.ts` (#40), `app/Data/Artifacts.ts` and `app/Data/Publish.ts`.

```sh
buddy maps:gate --release 2026-12-01.0                     # gate, then upload and move latest.json when it passes
buddy maps:gate --release 2026-12-01.0 --no-upload         # gate only
buddy maps:gate --release 2026-12-01.0 --accept-regression "why this regression is expected"
buddy maps:coverage --release 2026-12-01.0 [--countries FR,LU] [--sample 5000]  # rerun the coverage round trip
buddy maps:verify --release 2026-12-01.0                   # local files against the manifest
buddy maps:verify --release 2026-12-01.0 --remote [--fast] # the published copy in the bucket
```

## Layout

Locally under `config.mapshq.artifacts.path`, and in the bucket under `<prefix>/<release>/`:

| File | What it is |
|---|---|
| `streets-<shard>.jsonl.zst` | Tier 1 street documents (#34) |
| `places-<shard>.jsonl.zst`, `postcodes-<shard>.jsonl.zst`, `pois-<shard>.jsonl.zst` | Tier 1 places (#29), postcode areas (#30), points of interest (#145) |
| `addr-<cc>.sqlite` + `addr-<cc>.manifest.json` | Tier 2 store per country (#35) |
| `timezones.sqlite`, `boundaries.sqlite`, `countries.geojson`, `redirects.sqlite` | lookups (#154, #155), coverage map outlines (#128), id redirects (#58) |
| `release.json` | the sources and their dates, for credit lines (#44) |
| `gate.json`, `gate.md` | the release gate's report |
| `coverage.json` | the coverage round trip per country (#43), validated against `/api/coverage-qa.schema.json` |
| `manifest.json` | everything above, written last |

A file a release does not contain makes the manifest step fail, so stray build output never ships unlisted.

## Manifest

`manifest.json` lists every file with its `sha256`, `bytes`, `rows` (documents of a `.jsonl` file, addresses of a Tier 2 store, `null` elsewhere) and `contentHash` (the sha256 of the decompressed bytes for `.zst` files, so the same documents recompressed keep it). It also carries:

- `versions`: the Tier 1 schema, normalization (#31), Tier 2 format (#35), importance (#36), clustering, conflation and postcode versions. A reader refuses a release whose schema, normalization or Tier 2 format version differs from its own.
- `countries`: each country's address points, interpolated points, streets, places and postcodes, from the build's `CountryCoverage` rows.
- `sources`: slug, version, dates, licence and filled-in credit line of every source.
- `builder.commit`: the commit that built it (`MAPS_BUILDER_COMMIT` on the builder machine, else `git rev-parse HEAD`).

Hashing and counting stream every file; a multi-gigabyte shard is never read into memory.

## Release gate

`gateAndPublish` moves the build to `gating` and checks, in order:

1. **Counts.** Per country, address points, streets, places and postcodes against the last published release (`latest.json`'s manifest; without a bucket, the last uploaded build). A drop of more than `gate.maxDrop` (2%) fails; a rise of more than `gate.warnRise` (25%) is a warning. Fewer streets is only a warning where at most `gate.maxDrop` of the old ones' ids lead nowhere: the rest merged into streets of this release. A country the build was asked for with no data fails. Of countries the build did not cover only the places are compared, which come with every build.
2. **Structure.** The manifest is valid for this code, every file has its size and sha256, each country has its streets shard and Tier 2 store, 500 addresses sampled from each store are found at their own coordinates (so reverse geocoding works), and no street id stands for two streets in the build directory.
3. **Relevance.** When the structure is sound, the golden queries of every country in the release (`tests/golden/<cc>.jsonl`, prefix and one-typo variants included) run through `suggest` against the release itself: its Tier 1 documents loaded into an index of `MAPS_ENGINE` on the builder, its Tier 2 stores opened read-only. Judged by `config.mapshq.golden` and `tests/golden/baseline.json`, as `buddy maps:golden` judges them: 95% recall at 1 on clean addresses, 85% with one typo. A query names its street by the id it had when the query was drawn; where the release's redirects lead that id to another street, that street is the right answer.

4. **Coverage round trip.** With the release still loaded, records sampled from each country's data run through `suggest` the way people type them ([below](#coverage-round-trip)). A country under its thresholds is a warning, or a failure with `MAPS_COVERAGE_FAIL_GATE=true`. `--no-coverage` skips it.

The gate asks `gate.queries` queries at once (4, #369): the reports are the same for any number. Its log says how long loading the release, the golden queries and the round trip took.

The report goes to `gate.json` and `gate.md` in the release (and so into its manifest) and onto the build (`index_builds.gate`). `gate.md` names failing countries and queries in plain words.

A failing release fails the build with the first reasons in `index_builds.error`, and nothing is uploaded. `--accept-regression <reason>` accepts it anyway; a reason is required, and it is kept in the report, on the build and in `latest.json`.

## Coverage round trip

`app/Coverage/roundTrip.ts` and `app/Coverage/qa.ts` (#43) check that what the release contains can be found, country by country, at the level the country claims.

- **Claimed level.** The level a country's counts give, and never more than its `expectedLevel` in the coverage matrix (`app/Coverage/level.ts`): the houses of one city, or those of businesses, do not make a country `rooftop`.
- **Sampling.** `MAPS_COVERAGE_SAMPLE` records per country (2,000 by default), chosen by a seeded hash of their id, so the same release gives the same sample and the sample is not the id order. What is sampled follows the country's coverage level: address points from the Tier 2 store for `rooftop` and `interpolated`, streets for `street`, postcode areas for `postcode`, places for `place`.
- **Variants.** Each record is formatted the way the country writes addresses (its country profile) and searched as people type it: `full`, `no_postcode`, `no_locality`, and `abbreviated` (the street type shortened from the profile's dictionary, `ave` for `avenue`, `str` for `straße`). A variant that would repeat another is skipped.
- **Scores.** Per variant, the share of records whose id came first (`top1`) and among the first five (`top5`). The `full` variant is judged by `config.mapshq.coverage.roundTrip.thresholds` for the level: rooftop 90% / 97%, interpolated and street 85% / 95%, postcode 90% / 98%, place 80% / 95%.
- **Level.** For `rooftop`, most addresses found must come back `rooftop`; for `interpolated`, most must be `rooftop` or `interpolated`. Otherwise the country is flagged as not bearing out its level.
- **Trend.** Each country carries its figures from the five builds before, from `country_coverages.round_trip`, so a slide shows before it crosses a threshold.

The result is written to `coverage.json` in the release (listed in its manifest), onto each `CountryCoverage` row, and into the gate report and `gate.md`. The public coverage pages show the sample size, `top1`, `top5` and whether the level held (`roundTrip` in `GET /api/coverage.json`).

`buddy maps:coverage` (or `CoverageReportJob` on the builds queue) reruns the check on an assembled release, for some countries or a different sample size. It updates the `CountryCoverage` rows; it rewrites `coverage.json` and the manifest only when every country was checked and the release has not been uploaded. It exits non-zero when a country is flagged.

## Publication

When the gate accepts the release and `MAPS_ARTIFACTS_BUCKET` is set:

- Each file is streamed to the bucket, hashed on the way and checked against the manifest; S3 also keeps the sha256 as object metadata. A file with the same sha256 as in the previous release is copied inside the bucket instead. `manifest.json` goes last, so a prefix with a manifest is a finished upload. A `BuildArtifact` row records each object key.
- The build moves to `uploaded`.
- `latest.json` is written only for a release that passed (or was overridden) and whose uploaded `manifest.json` is byte for byte the one gated.
- Retention: the release `latest.json` names, the two built before it, and anything built after it stay; older releases are deleted. Prefixes without a manifest (unfinished uploads) are left alone and reported.

Without a bucket the gate is recorded and the build stays at `gating`; load the release locally with `buddy maps:load`.

Swapping a published release in on the serving box is #41.
