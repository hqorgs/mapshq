# Staging schema, version 2

Every address and street source is converted into one Parquet schema before anything else reads it (#21).
Conflation (#33) and street clustering (#34) read only these columns, never a source's own.

- Column list and validator: `app/Data/StagingSchema.ts`
- Staging run: `app/Data/Staging.ts`, driven by `app/Jobs/StageSourceJob.ts`
- Source mappings: `app/Data/sources/` (one SQL file per kind of source, plus `index.ts`)
- Country bounding boxes: `app/Data/CountryBounds.ts`
- Tests: `tests/data/staging-schema.test.ts`, `tests/data/stage-source-job.test.ts`, `tests/data/os-open-names.test.ts`, `tests/data/de-by-streets.test.ts`

## Columns

| Column | Type | Meaning |
|---|---|---|
| `source_slug` | VARCHAR | The `DataSource` slug the row came from (never NULL; see below) |
| `source_id` | VARCHAR | The record's id in its source (Overture: the GERS id) |
| `country` | VARCHAR | ISO 3166-1 alpha-2, upper case |
| `region` | VARCHAR | First-level division (state, province, Land), as written by the source |
| `district` | VARCHAR | Intermediate division (county, Kreis, borough). Searched like a town, except where the country's profile says people never give it (`districtIsPlace`: US counties, #290) |
| `locality` | VARCHAR | The municipality or settlement the address belongs to |
| `postal_city` | VARCHAR | The postal town where it differs from the locality |
| `postcode` | VARCHAR | As written |
| `street` | VARCHAR | Street name as written; NULL for addresses in villages without street names; an Estonian small place (`Ülase väikekoht` of `Külitse alevik,Ülase väikekoht`) is the street of its village; a Spanish `CALLE CAÑADA, LA` is `CALLE LA CAÑADA` |
| `number` | VARCHAR | House number with any suffix, as written; a Czech or Slovak one is both numbers, `677/10` (registry number, then street number); a Croatian one misread from the street's name (`Ulica 53`) is put right; a Canadian `624.0 A` is `624 A`; the eight digits Baden-Württemberg gives a building without a number are none; an Estonian or Latvian one may be the house's name (`Tohvri`); NULL for a street source's rows, which place a street, not an address |
| `unit` | VARCHAR | Flat, suite or unit designator, as written |
| `lat`, `lon` | DOUBLE | WGS 84 |
| `placement` | VARCHAR | `rooftop`, `entrance`, `parcel`, `range` or `unknown` |
| `retired` | BOOLEAN | The source marks the record retired or its lifecycle ended |
| `street_alt` | VARCHAR | The same street's name in the area's other language (Welsh, Scottish Gaelic), or with the street type a Spanish record leaves uncertain, searchable but never displayed; NULL where the source gives none |

Text columns are trimmed and empty strings become NULL; nothing is folded here. Folding (#31)
happens where keys are built, with `foldText`, so the staged files keep the source's spelling for
display. `unknown` placement means the source does not say: Overture carries no placement.

Version 2 added `street_alt` (#26). A row without a number is a street, not an address: conflation
counts such rows apart (`streetOnly` in its report) and never flags them ambiguous, clustering gives
a street with nothing else `n_addr: 0`, and neither the postcode step nor Tier 2 reads them.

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
| `outside_region` | The point is far outside the region the row names (Italy only: its register puts nearly all of Stalettì in Calabria around Rome) |
| `no_street_or_locality` | Street and locality are both empty |
| `nameless_street` | The register's words for a street without a name (`CALLE NINGUNO` in Mexico, `SourceMapping.namelessStreets`) |

A row with no street but a locality is kept: that is how villages without street names are
addressed (#34).

## Source mappings

A mapping is `app/Data/sources/<name>.sql`, a `SELECT` producing every column above except
`source_slug`, plus `source_key`: the record's own source identifier. `{{input}}` and
`{{country}}` are substituted as quoted literals. Its entry in `app/Data/sources/index.ts` declares
the providers it stages, where a release's files are (`input(version)`, so a release change is one
config value), the input columns it reads, the schema-version check, and ordered rules from
`source_key` to `DataSource` slug. A mapping that names `slugs` stages only those sources; one
without stages every source of its providers (`mappingForSource`). A mapping with `prepare` fetches
and converts its release first, into `<build dir>/sources/<mapping>/<version>/` (kept across builds,
so a second build of the same release does not download it again), and stages the file it returns.
Where the publisher replaces its file every week (Bavaria, #25), the prepared copy is also kept in the
artifacts bucket (`app/Data/KeptSources.ts`).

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
| `os-open-names` | `national`, slug `os-open-names-gb` only | OS Open Names named roads, release from `MAPS_OS_OPEN_NAMES_VERSION` (`YYYY-MM`); see below |
| `us-nad` | `nad`, slug `nad-us` only | The USDOT NAD, compile from `MAPS_US_NAD_VERSION`; see docs/data/us-coverage.md |
| `us-cities` | `national`, the slugs in `US_CITY_SOURCES` only | Address files US cities publish themselves, snapshot from `MAPS_US_CITIES_VERSION`; see docs/data/us-coverage.md |
| `ca-cities` | `national`, the slugs in `CA_CITY_SOURCES` only | Address files Canadian municipalities publish themselves, snapshot from `MAPS_CA_CITIES_VERSION`; a village municipality's rows name no place and take the nearest registered house's |
| `ie-valuation` | `national`, slug `tailte-ie-valuation` only | Streets and houses of Ireland's valuation list, snapshot from `MAPS_IE_VALUATION_VERSION`; see below |
| `eu-cities` | `national`, the slugs in `EU_CITY_SOURCES` only | Address registers of European cities (Sofia, eight in Greece), one file per country, snapshot from `MAPS_EU_CITIES_VERSION`; `app/Data/sources/eu-cities.ts` |
| `ni-streets` | `national`, slug `osni-gb-streetnames` only | Northern Ireland's street gazetteer with the settlement around each street, snapshot from `MAPS_NI_STREETS_VERSION`; see below |
| `openaddresses` | `openaddresses` | One pinned file per source with its SHA-256, `app/Data/sources/openaddresses.ts`; see docs/data/openaddresses-europe.md |

### OS Open Names (#26)

Great Britain has no open address register, so its streets come from OS Open Names (Open Government
Licence v3.0, licence review S36): about 884,000 named roads, each a row with no number. `prepare`
(`app/Data/sources/os-open-names.ts`):

1. reads the release and its GB CSV archive's size and MD5 from the OS downloads API
   (`https://api.os.uk/downloads/v1/products/OpenNames`). OS serves only its latest release, so a
   pinned version that is no longer current fails, naming the version to pin;
2. downloads the archive (about 100 MB) and checks both;
3. checks the header file against the columns the mapping reads, then streams the `Named Road` and
   `Postcode` rows of the 820 data files out of the archive (each entry's CRC-32 checked) into two
   gzipped CSVs;
4. converts them to `named-roads.parquet` and `postcodes.parquet` with DuckDB, moving each point
   from British National Grid (EPSG:27700) to WGS 84 with the `spatial` extension and recording the
   release in the files' metadata, then removes the archive and the CSVs.

The populated place is the locality (the district, then the county where there is none), the region
the region, the postcode district (`SW1A`) the postcode, NAME1 the street and NAME2 `street_alt`.
Welsh places come as both names in one value (`Barri / Barry`); clustering indexes each half as a
locality as well. Northern Ireland is not in OS Open Names.

Its 25,643 streets come from Ordnance Survey of Northern Ireland's gazetteer (#379, S84), a name and
a point each. `prepare` (`app/Data/sources/ni-streets.ts`) gives each the settlement its point lies
in, by the outlines of the statistics agency, or the nearest one, and the nearest town of 2,500
people or more as `postal_city`. It has no postcodes.

Ireland's valuation list (#381, S86) has the address lines and the point of 156,000 commercial
properties. `prepare` (`app/Data/IrishValuation.ts`) reads the street and the house number, leaves out
the valuer's own lot numbers, and gives each street the town its line names, when the national
gazetteer has it nearby. A property with no such town takes the nearest one's. One row is one house,
or a point of a street without a number, which stages as a street.

The same archive carries Great Britain's 1.74 million unit postcodes, which OS takes from
Code-Point Open and places in a populated place, district and region (Code-Point Open itself names
none). `prepare` writes them to `postcodes.parquet` beside the named roads, and staging stages them
as unit postcodes (below), so a unit and the streets around it name the same locality.

## Unit postcodes

A mapping with `postcodes` also stages the unit postcodes its source publishes on their own, through
`app/Data/sources/<name>-postcodes.sql`, into a file conflation does not read:

```
<config.mapshq.build.dir>/<release>/stage/country=GB/postcodes/os-open-names.parquet
```

| Column | Type | Meaning |
|---|---|---|
| `source_slug` | VARCHAR | As for rows, from the same `sourceSlugs` rules |
| `code` | VARCHAR | The code as written (`SW1A 2AA`) |
| `lat`, `lon` | DOUBLE | WGS 84 |
| `locality` | VARCHAR | The place the code lies in |
| `region` | VARCHAR | First-level division |

A blocked source's codes are dropped with its rows; a code without a point inside the country, or
without a code, is dropped and counted. The stage report's `postcodes` holds the file, its SHA-256
and the counts. The postcodes step (#30) adds every staged code no address names as a unit with no
addresses (`docs/data/pipeline.md`).

## Running it

`StageSourceJob` takes an `IndexBuild` id and a `SourceRelease` id (and optionally the countries
to stage; by default the data source's country). It moves the build to `staging` through
`transition`, records `{ "<CC>": { "staging": "running" | "done" } }` in `IndexBuild.steps`,
reports progress with `setJobProgress` under `index-build:<id>`, and writes `rowCount`, `checksum`
and `schemaVersion` on every `SourceRelease` of that version whose slug received rows (one Overture
country file feeds several sources in Germany, Belgium and the United States).

DuckDB is a build-time tool: the builder needs `duckdb` (here `pantry/.bin/duckdb`), with the
`httpfs` extension for S3 sources and `spatial` for OS Open Names. Its spill directory is `storage/framework/cache/duckdb`.

Inspect a staged file with:

```sh
pantry/.bin/duckdb -c "describe select * from 'storage/maps/builds/<release>/stage/country=FR/*.parquet'"
```
