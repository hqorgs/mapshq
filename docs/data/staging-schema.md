# Staging schema, version 1

Every address source is converted into one Parquet schema before anything else reads it (#21).
Conflation (#33) and street clustering (#34) read only these columns, never a source's own.

- Column list and validator: `app/Data/StagingSchema.ts`
- Staging run: `app/Data/Staging.ts`, driven by `app/Jobs/StageSourceJob.ts`
- Source mappings: `app/Data/sources/` (one SQL file per kind of source, plus `index.ts`)
- Country bounding boxes: `app/Data/CountryBounds.ts`
- Tests: `tests/data/staging-schema.test.ts`, `tests/data/stage-source-job.test.ts`

## Columns

| Column | Type | Meaning |
|---|---|---|
| `source_slug` | VARCHAR | The `DataSource` slug the row came from (never NULL; see below) |
| `source_id` | VARCHAR | The record's id in its source (Overture: the GERS id) |
| `country` | VARCHAR | ISO 3166-1 alpha-2, upper case |
| `region` | VARCHAR | First-level division (state, province, Land), as written by the source |
| `district` | VARCHAR | Intermediate division (county, Kreis, borough) |
| `locality` | VARCHAR | The municipality or settlement the address belongs to |
| `postal_city` | VARCHAR | The postal town where it differs from the locality |
| `postcode` | VARCHAR | As written |
| `street` | VARCHAR | Street name as written; NULL for addresses in villages without street names |
| `number` | VARCHAR | House number with any suffix, as written |
| `unit` | VARCHAR | Flat, suite or unit designator, as written |
| `lat`, `lon` | DOUBLE | WGS 84 |
| `placement` | VARCHAR | `rooftop`, `entrance`, `parcel`, `range` or `unknown` |
| `retired` | BOOLEAN | The source marks the record retired or its lifecycle ended |

Text columns are trimmed and empty strings become NULL; nothing is folded here. Folding (#31)
happens where keys are built, with `foldText`, so the staged files keep the source's spelling for
display. `unknown` placement means the source does not say: Overture carries no placement.

## Layout

```
<config.mapshq.build.dir>/<release>/stage/country=FR/overture-addresses.parquet
<config.mapshq.build.dir>/<release>/stage/country=FR/overture-addresses.json
```

One file per country and mapping. The JSON report holds the source version, the input path, the
schema version read from the input, row counts before and after filtering, the drop counts per
reason, rows per `DataSource` slug, the file's size and SHA-256. Its presence marks the country as
staged: a rerun skips it, so the step resumes after a failure. A build never mixes two versions of
one mapping; staging a second version into the same build fails.

Rows are written sorted by `(source_slug, locality, street, number, unit, source_id, lat, lon)` (sorting by place keeps the text columns compressible) with insertion order preserved, so
staging the same input twice gives byte-identical Parquet.

## Filters

Applied at staging, counted per source in the report and the job log:

| Reason | Rule |
|---|---|
| `blocked` | The row's `DataSource` status is neither `approved` nor `conditional` (docs/legal/data-licences.md) |
| `retired` | `retired` is true |
| `outside_country` | No coordinates, or the point is outside every bounding box of the country |
| `no_street_or_locality` | Street and locality are both empty |

A row with no street but a locality is kept: that is how villages without street names are
addressed (#34).

## Source mappings

A mapping is `app/Data/sources/<name>.sql`, a `SELECT` producing every column above except
`source_slug`, plus `source_key`: the record's own source identifier. `{{input}}` and
`{{country}}` are substituted as quoted literals. Its entry in `app/Data/sources/index.ts` declares
the providers it stages, where a release's files are (`input(version)`, so a release change is one
config value), the input columns it reads, the schema-version check, and ordered rules from
`source_key` to `DataSource` slug.

Before writing anything a run checks, in order, and fails with a message naming the problem:

1. Every input column the mapping reads exists with the declared type.
2. The input's schema version is supported (Overture: major 2, from the `schema_versions` file
   metadata).
3. The mapping's output has exactly the staging columns and types.
4. Every `source_key` maps to a slug, and every slug exists in `DataSource`.
5. Every staged `placement` is one of the five values.

After writing, the file's own schema is checked again before it is moved into place.

| Mapping | Providers | Input |
|---|---|---|
| `overture-addresses` | `overture` | `s3://overturemaps-us-west-2/release/<release>/theme=addresses/type=address/*`, release from `MAPS_OVERTURE_RELEASE` |

## Running it

`StageSourceJob` takes an `IndexBuild` id and a `SourceRelease` id (and optionally the countries
to stage; by default the data source's country). It moves the build to `staging` through
`transition`, records `{ "<CC>": { "staging": "running" | "done" } }` in `IndexBuild.steps`,
reports progress with `setJobProgress` under `index-build:<id>`, and writes `rowCount`, `checksum`
and `schemaVersion` on every `SourceRelease` of that version whose slug received rows (one Overture
country file feeds several sources in Germany, Belgium and the United States).

DuckDB is a build-time tool: the builder needs `duckdb` (here `pantry/.bin/duckdb`), with the
`httpfs` extension for S3 sources. Its spill directory is `storage/framework/cache/duckdb`.

Inspect a staged file with:

```sh
pantry/.bin/duckdb -c "describe select * from 'storage/maps/builds/<release>/stage/country=FR/*.parquet'"
```
