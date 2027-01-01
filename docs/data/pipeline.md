# Address pipeline: staging to Tier 1 documents

The build steps one country goes through, in order, with where each one's rules live. Every step
writes into the build's working directory (`config.mapshq.build.dir`, default `storage/maps/builds`,
one directory per release), records its state per country in `IndexBuild.steps`, skips a country it
has already finished, and deletes its intermediate files as soon as the next query has read them.

## Running a build (#37)

```sh
buddy maps:build --release 2026-11-18.0 --countries FR,LU   # the whole pipeline, then the release gate
buddy maps:build --release 2026-11-18.0 --resume            # continue it: finished countries are skipped
buddy maps:build --countries FR --only stage                # one step in this process: stage, conflate, localities, cluster, postcodes, ranges, businesses, timezones, boundaries, pois
```

Without `--countries`, a build covers every launch country (`config.mapshq.countries`) that has an
approved or conditional address source in `DataSource`. Before any work starts the command:

- refuses a release id that already has a build, unless `--resume` is passed, and a build that has
  been uploaded (a release is never rebuilt);
- refuses the whole build when a country it names has no approved or conditional address or street
  source, listing every such country and its blocked sources (a blocked source is never staged);
- pins the source releases it will stage (`SourceRelease` at the pinned version of each mapping:
  Overture's, and OS Open Names' for Great Britain's streets, #26) and records them on the build
  (`index_build_source_releases`).

The work is a Stacks queue batch on the `builds` queue (`app/Commands/MapsBuild.ts`):

1. One `BuildCountryJob` per country runs stage, conflate, localities, cluster, postcodes, ranges,
   businesses and the Tier 2 store
   in order. Failures are allowed, so one country failing does not stop the others. Each step skips
   itself when its output is current, so a retry or a resumed build picks up where the country
   stopped. The job's timeout is sized to the largest country (the US), and the queue renews its
   lease while it runs (stacksjs/stacks#3572), so a long step is not handed to a second worker.
2. `AssembleReleaseJob` is the batch's persistent `finally` handler, stored with the batch, so it
   fires when the last country finishes, whichever worker that is. If any country is unfinished,
   the build is left `failed` and its error names each one (`LU at staging (failed)`) with the last
   failure. The finished countries' outputs stay, and `--resume` redoes only the rest. Otherwise it
   assembles the release directory (`app/Data/Assemble.ts`, below) and dispatches
   `GateReleaseJob` ([releases.md](releases.md)).

Progress is in the database at any moment: per country and step in `index_builds.steps`
(`running`, `done`, `failed`), and as a percentage with a message in the build's job progress. Each
step is recorded with a compare-and-swap on the column, so countries finishing at the same time on
different workers never overwrite each other. While countries are at different steps, the build's
status is the furthest step any of them has reached.

Options for the end of the build: `--without places,pois,timezones,boundaries,shapes` leaves
release-wide parts out; `--accept-regression <reason>`, `--no-golden` and `--no-upload` go to the
release gate; `--input <path>` reads a local copy of the Overture addresses release instead of its S3
path.

With the `sync` queue driver (development) the command runs the whole build before it returns. With
`database` or `redis`, it returns once the batch is queued, and the builds queue's workers do the work.

### From the admin area (#126)

`/admin/builds` lists builds with their trigger and starts one; a build's page shows its steps,
source releases, artifacts with checksums, the release gate table and the build report. Staff can:

- **Start** a build of a release (`POST /api/admin/builds`).
- **Resume** a failed or cancelled one: only its unfinished countries run again.
- **Cancel** one that has not reached the bucket. Its batch stops handing out countries, a running
  country stops at its next step, nothing is assembled, and the build is failed and reported.

Every action needs a reason and is filed in the audit log (`support.build_*`), and the build's page
lists those entries. The confirmation states the cost: the last finished build's duration at
`MAPS_BUILDER_HOURLY_COST`. Start and resume are refused while another build is queued, working
or waiting at `gating`. Taking a release live and rolling it back is `buddy maps:publish` and `buddy maps:rollback` (#41, DEPLOY.md "Index releases").

## Scheduled refresh (#42)

```sh
buddy maps:refresh --dry-run      # is there a newer Overture release, and could its build start now?
buddy maps:refresh                # start it (also with the schedule off)
buddy maps:refresh --overture 2026-12-16.0 --stale-check
```

`CheckSourceReleasesJob` runs daily (`app/Scheduler.ts`, 05:15) when `MAPS_REFRESH_ENABLED=true`
(`app/Data/Refresh.ts`):

- It lists the public Overture bucket anonymously and takes the newest release whose addresses
  theme has landed. A release is only newer than the newest Overture version any build was pinned
  to (`index_build_source_releases`), so a refresh that failed is not retried by itself: resume it
  with `buddy maps:build --release <id> --resume`.
- No refresh starts while a build is `queued`, working, or at `gating` (gated and waiting); the
  check and the start run under a cache lock, and release ids are unique, so two checks at once
  cannot start two builds.
- `RefreshIndexJob` starts the build with the Overture release id as the release id and
  `trigger = refresh`, for every launch country with an approved or conditional source.
- `MAPS_REFRESH_PUBLISH=auto` uploads a release that passes the gate and moves `latest.json`.
  `approval` (the default) keeps it at `gating` until `buddy maps:gate --release <id>` publishes it.
  How the serving box picks up a new `latest.json` is #41.
- The same daily run mails an alert when no build has been published within
  `MAPS_REFRESH_STALE_DAYS` (45).

Every build, refresh or not, ends with a report (`app/Data/BuildReport.ts`), stored on
`index_builds.report` and mailed to `MAPS_REFRESH_REPORT_EMAIL` (or `ALERTS_EMAIL`). It is written after the release gate
(published, waiting for approval, kept local or failed) and when countries or the assembly fail. It
holds:

- the outcome, and the failures in plain sentences;
- per country, the counts against the previous release, golden-query recall (clean and with a
  typo) and the coverage round trip;
- the duration, and the builder cost at `MAPS_BUILDER_HOURLY_COST` dollars an hour.

Production builds on a rented builder machine (#38), never on the serving host: `buddy maps:build:remote`, and the refresh with `MAPS_REFRESH_BUILDER=remote`. `docs/runbooks/builder.md` has the steps.

## Steps per country

| Step | Job | Reads | Writes | Rules |
|---|---|---|---|---|
| Stage (#21, #22) | `StageSourceJob` | a source release | `stage/country=CC/<mapping>.parquet` | [staging-schema.md](staging-schema.md) |
| Street gaps (#270) | `StageStreetGapsJob` | the staged addresses, TIGER/Line ADDRFEAT and PLACE (US only) | `tiger/country=US/street-gaps.parquet`, `stage/country=US/tiger-streets.parquet` | `app/Data/StreetGaps.ts`; part of the stage step, see [Streets without addresses](#streets-without-addresses-270) |
| Streets only businesses name (#389, #390) | `StageStreetGapsJob` | the staged addresses, and INEGI's business directory (MX) or the Overture places theme (CA, ES, IT, PT) | `unlisted-streets/country=CC/streets.parquet`, `stage/country=CC/unlisted-streets.parquet` | `app/Data/UnlistedStreets.ts`; part of the stage step |
| Hamlets without a street (#486, #487) | `StageStreetGapsJob` | the staged streets, GeoNames' table of the country (DE: Bavaria only, SE) | `hamlets/country=CC/hamlets.parquet`, `stage/country=CC/hamlets.parquet` | `app/Data/Hamlets.ts`; part of the stage step |
| Conflate (#33) | `ConflateCountryJob` | `stage/country=CC/*.parquet`, TIGER/Line ZCTA520 (US only) | `conflate/country=CC/addresses.parquet`, `street-keys.parquet` | `app/Data/Conflation.ts`, `app/Data/SourcePriority.ts` |
| Localities (#29) | `BuildLocalitiesJob` | the conflated addresses, the country's municipality source | `localities/country=CC/street-municipalities.parquet` | `app/Data/LocalityTable.ts`; see [Localities](#localities-29) |
| Other names (#391) | `ClusterStreetsJob` | the conflated addresses, the Overture places theme | `other-names/country=CC/names.parquet` | `app/Data/OtherNames.ts`; see [Other names of a street](#other-names-of-a-street-391) |
| Cluster (#34) | `ClusterStreetsJob` | the conflated addresses, the streets' other names | `cluster/country=CC/streets.jsonl.zst`, `addresses/country=CC.parquet` (Tier 2 input), `addresses/country=CC.streets.parquet` (streets without addresses) | `app/Data/Clustering.ts`, `app/Data/StreetDocument.ts`, `app/Data/Importance.ts` |
| Postcodes (#30) | `BuildPostcodesJob` | the conflated addresses, and unit postcodes a source staged (`stage/country=CC/postcodes/*.parquet`: Great Britain's, from OS Open Names, #26) | `postcodes/country=CC/` areas and unit postcodes | `app/Data/Postcodes.ts`; a staged unit no address names joins with no addresses, its area's importance counting it as `ADDRESSES_PER_UNIT` (15) |
| Ranges (#28) | `BuildRangesJob` | the Tier 2 input, TIGER/Line ADDRFEAT (US only) | `tiger/country=US/ranges.parquet` | `app/Data/TigerRanges.ts`; see [US address ranges](#us-address-ranges-28) |
| Businesses (#322) | `BuildBusinessHousesJob` | the Tier 2 input, the streets without addresses, the Overture places theme | `businesses/country=CC/houses.parquet` | `app/Data/BusinessHouses.ts`; see [House numbers from business addresses](#house-numbers-from-business-addresses-322) |
| Tier 2 store (#35) | `BuildCountryJob` | `addresses/country=CC.parquet` and `.streets.parquet` (streets without a number), the unit postcodes, the served ranges, the houses of businesses | `tier2/addr-cc.sqlite` with its manifest | [tier2-format.md](tier2-format.md) |

## Release assembly

Once every country is done, `AssembleReleaseJob` builds the release-wide parts and gathers
everything into `<config.mapshq.artifacts.path>/<release>/`, rebuilt from the build's outputs each
time:

| File | From | Rules |
|---|---|---|
| `streets-<shard>.jsonl.zst` | every country's clustered documents, emitted once per region | `app/Data/Clustering.ts` (`SHARDS`) |
| `postcodes-cc.jsonl.zst` | the country's postcode areas | `app/Data/Postcodes.ts` |
| `addr-cc.sqlite`, `addr-cc.manifest.json` | the country's Tier 2 store | [tier2-format.md](tier2-format.md) |
| `places.jsonl.zst` (#29) | GeoNames `cities500`, each covered country's own table for its villages (#356), Ireland's townlands from its national gazetteer and `alternateNamesV2` (205 MB, names per language), downloaded once into `sources/geonames` | `app/Jobs/BuildPlacesJob.ts` |
| `pois.jsonl.zst` (#145) | the Overture places theme, while `config.mapshq.poi.enabled` is set | see below |
| `timezones.sqlite` (#154) | Timezone Boundary Builder, downloaded once into `sources/timezones` | [../api/timezone.md](../api/timezone.md), `app/Data/Timezones.ts` |
| `boundaries.sqlite` (#155) | Overture divisions for the build's countries, staged once into `sources/boundaries` | [../api/boundaries.md](../api/boundaries.md), `app/Data/Boundaries.ts` |
| `countries.geojson` (#128) | Natural Earth outlines, downloaded once into `sources/natural-earth` | `app/Data/CountryShapes.ts` |
| `prefix-<release>.sqlite` (#9) | the assembled Tier 1 documents | degraded mode, [ADR 0002](../adr/0002-availability.md) |
| `tier1-<release>.sqlite` (#224) | the assembled Tier 1 documents, while `MAPS_SQLITE_ARTIFACT` is set (the builder sets it) | `app/Search/SqliteStreetIndex.ts`, below |
| `release.json` (#44) | the staged sources and their dates | `app/Search/release.ts` |
| `redirects.sqlite` (#58) | the previous release's ids: its local copy, or fetched from the artifacts bucket and checked against its manifest | `app/Search/idStability.ts` |

A place answers to its county as well as its region where that is the one people write (`clovelly
devon`, `ballymacarbry waterford`): `app/Data/CountyNames.ts` holds the countries and the words left
out of a county's name.

The release-wide steps also run on their own with `--only timezones`, `--only boundaries` and
`--only pois`.

The points-of-interest step scans the whole places theme, so it runs only while
`config.mapshq.poi.enabled` is set, or when named (`--only pois`, or `buddy maps:pois` with its own
`--min-confidence` and `--max-documents`). It keeps open, named, categorized places at or above
`poi.minConfidence`, scores them (`poiImportance`), and keeps the `poi.maxDocuments` most important.
It leaves out places whose point is not their own (`misplacedPoisSql`, #392): ten or more at one point
that name as many different streets and mostly no single one, and every place of a postcode where at least a hundred, and half of
its own, stand on such points. Overture 2026-12-16.0 has some 40,000 of the first kind, and gives 36,504
places from all over Germany the postcode of Groß-Umstadt (64823; 737 in 2026-11-18.0). The report
counts them per country as `misplaced`.
The output is sorted by id, so two builds of one release are byte-identical.

`tier1-<release>.sqlite` is the whole Tier 1 index as `MAPS_ENGINE=sqlite` serves it. A host on
that engine fetches it with the release and adopts it (`maps:publish`, `maps:load`): the file is
hard-linked into `MAPS_SQLITE_DIR`, so the import (34 minutes and a 2.9 GiB peak for the launch
countries) stays on the builder, and the release directory and the engine share its disk blocks.
A host on any other engine neither fetches nor checks it. It is left out with `--without tier1`.

The release's manifest, the release gate and publication to the artifacts bucket are described in
[releases.md](releases.md).

## Conflation

- **Street id.** `COUNTRY|region|locality|street`, each part folded by `foldText`, hashed with
  XXH64 to 63 bits (`app/Data/StreetKey.ts`). The key is built in Bun, never in SQL, so build and
  API fold alike. Locality is the staged locality, or the postal city when a source has none,
  or the postcode's area (a ZIP without its +4) when it has neither, or a map cell of a twentieth of a
  degree when it has no postcode either.
  The same inputs always give the same ids, and an unchanged street keeps its id across source
  releases because nothing but its own name and place enters the key. Where a city has two streets of
  one name, the previous release says which is which (see Clustering).
- **Places.** A row with no locality, postal city or postcode takes the place of the nearest row that
  has one: on the same street within 250 m, else on any street within 500 m
  (`app/Data/MissingPlaces.ts`, #242). 112,924 Serbian rows name none, and tried on rows that do, the
  neighbour's place is the right one for 99.7%. The neighbour has to be of the same region, but a row
  that names no region either asks any and takes its region too (9,852 in Canada, #407). The report's
  `placeless` counts them. The United
  States uses its municipality polygons instead.
- **Spellings.** Statistics Canada writes `Dunlop ST W` and the city `Dunlop Street West`. The second
  takes the key of the first, the country's larger source, so a street is there once (`joinSpellings`,
  #331); the report's `respelled` counts them. Names one source itself tells apart in a town (`Royal
  Oak PL`, `Royal Oak PLAZA`) stay two streets.
- **Names whose letters are the same are one street**, wherever the words break: `St Assam's Park` and `St Assams
  Park`, `Willowcrest Dr` and `Willow Crest Drive` (`app/Data/WordBreaks.ts`, #456). A lone letter and every number
  still count, so `Lake S Drive` is not `Lakes Drive`. On trial build 2026-12-16.17 this joins 41,300 streets that
  stood within 1.5 km of each other, 37,900 of them American. Both spellings find the street.
- **Postcodes.** A house without a postcode takes the one another source gives the same house: same
  street, number and unit within 75 m. Without it the two would share no key below.
- **Missing postcodes.** Italy's and Serbia's registers give no postcode, and half of Germany's none
  either. Last of all, when keys and duplicates are settled, such an address takes the one code its town
  has in GeoNames' postal file, if most of its three nearest businesses give the same one. In a town with
  several codes all three have to agree, and in Greece, which has no such file, everywhere (#387). A code GeoNames does not list for a
  town is one of it all the same when ten of its businesses give it, and a tenth of them all: half of
  Bitterfeld-Wolfen lies in 06749 (#378). Every other address stays without one
  (`app/Data/MissingPostcodes.ts`, #348). Estonia's codes are of single streets and houses, and its
  register publishes them in a file of their own: an address takes the code of the entry it stands on,
  of the one with its name in its village, or the one its three nearest entries share
  (`app/Data/RegisterPostcodes.ts`). A register's own code stays. The report's
  `postcodes` counts them, and says how often the rule gives back a code the register does have: a
  country where that is under 99% takes none.
  In the United States the three nearest Census block sides within 200 m have to agree (#362). Where they do not,
  or are farther off, the address takes the ZIP code of the Census area it lies at least 150 m inside
  (TIGER/Line ZCTA520, #407), if at least 90% of the codes known in that area are the area's own: many areas of
  2020 have been split since. An address without any town then takes the town of that ZIP code. `byArea`,
  `areaChecked` and `areaRight` count this rule apart, and it is left out where under 97% of the codes known
  away from the blocks are given back.
- **Copies.** A source that only republishes another staged one is left out first, and the report's
  `superseded` counts its rows: Overture's `overture-us-nad` where the direct `nad-us` is staged (#23).
- **Duplicates.** Same `(cut, country, postcode or folded locality, folded street, number, unit)`
  and within 75 m of the group's best row: one address. The best row is chosen by placement class
  (rooftop or entrance, unknown, parcel, range), then provider rank (national register and
  Overture, NAD, OpenAddresses, businesses' own addresses (`overture-business-*`, #396), TIGER,
  GeoNames, OSM), then slug and record id.
- **Ambiguous.** Same key, farther than 75 m: both kept, both flagged. Never a street-only row
  (no number, OS Open Names): one road name twice in a postcode district is two stretches of road.
- **Separate layers.** A provider in `SEPARATE_PROVIDERS` (the OSM gap layer, licence row S31)
  is its own cut: deduplicated only against itself, never merged with anything else.
- **Collisions.** Every conflated and clustered country's ids are checked together; two keys on
  one id fail the build.
- **Report.** `conflate/country=CC/report.json`: rows in, duplicates removed, duplicate rate,
  ambiguous rows, addresses (rows with a number), street-only rows, duplicates per (kept source,
  removed source).

## Localities (#29)

Address sources often name a street's postal community or district instead of its city:
Massachusetts' statewide addresses put Dorchester, Roxbury and Jamaica Plain streets in those
names and never in "Boston"; Berlin's put streets in Mitte or Prenzlauer Berg. The locality table
adds each street's municipality to its searchable `locality[]`, so "Adams St Boston" uses the
locality too. The displayed locality stays the source's ("Dorchester, MA 02122" is how the address
is written).

- **Sources.** Only a source cleared for the search index can name municipalities
  (`MUNICIPALITY_SOURCES`). The boundary index (#155) cannot: it is ODbL and kept apart from search
  (S42, S28). The United States use the Census Bureau's TIGER/Line PLACE layer, every incorporated
  place and census-designated place, a US federal work under licence row S34, of the same vintage
  as the address ranges (`MAPS_TIGER_VINTAGE`). One zip per state is kept under
  `<build dir>/sources/tiger/<vintage>/place/`, and for the next machine under `sources/tiger/<vintage>/`
  beside the releases, so the Census Bureau's server is asked once for each file (#437). A country without a source passes the step
  unchanged.
- **Names.** The PLACE name, except for consolidated governments, whose city is the part before
  the first `-`, `/` or `,` ("Nashville-Davidson metropolitan government (balance)" is Nashville,
  "Lexington-Fayette" Lexington). A consolidated name that leaves only a county names nothing.
  The rule is `municipalName`, in Bun.
- **Streets.** Each address point (duplicates removed) is placed in the polygon that contains it.
  A street gets every municipality holding at least 20% of its points (`MIN_MUNICIPALITY_SHARE`),
  the largest share first.
- **Clustering** adds them after the source's localities. Its report records the table's SHA-256,
  so a new or changed table reclusters the country and an unchanged one does not.
- **Report.** `localities/country=CC/report.json`: polygons read and named, addresses and how many
  lie in a municipality, streets and how many were given one, and the conflated file's SHA-256. The
  step keeps a table built from the same conflated addresses and vintage.
- **Measured.** Overture's 146,395 Boston and Brookline addresses (2026-11-18.0) land on 1,615
  streets, all of them placed, in under two seconds. Roxbury, Dorchester and Jamaica Plain streets
  gain "boston"; Brookline's keep "brookline".

**Former towns.** Cities that merged with their neighbours have streets people file under another
name than the register does (#324). Where the register names the old town (`North York`), the
country profile's `cityDistricts` adds the city. Where it names the city (`Gatineau`), GeoNames'
postal code file adds the old town, `Hull`, by the first three characters of the code
(`app/Data/PostTowns.ts`). Either way the street is found by both names, and its id and the town
it is shown with stay as the register has them.

## Clustering

- One document per street key. Points are binned into 1.5 km cells; cells that touch, diagonals
  included, form one cluster, so separate clusters are always more than one empty cell apart.
  In a first release the largest cluster takes the street id and every other one the id of `key#cx:cy`
  (its lowest cell). After that each cluster keeps the id the previous release gave it (#263,
  `clusterIds`): the build fetches that release's street shard and redirect table and looks up where
  each id was. So when the smaller of two streets becomes the larger, their ids do not swap, and the id
  of a street that left the data does not pass to another of the same name. The cluster report's
  `keptIds` counts the documents this changed. The Tier 2 input uses the same ids.
- A street in a city-state (Berlin), or in a district of a city its register never names (Belgrade's
  give `Stari Grad`), lists the city as well: `cityRegions` and `cityDistricts` in the country's
  profile. Belgrade's district is still what is shown, its addresses having no postcode to tell two
  streets of one name apart; Berlin's show Berlin.
- `townName` in a profile is the name people write for a town, where the register's is another:
  `Vilniaus m.` is Vilnius (#246), `Paris 5e Arrondissement` is Paris and `Mitte` in the Land Berlin
  is Berlin (#252). The register's name stays searchable, and the street id is made of it.
- A Serbian street after a prince is found by both its names: `Kneza Mihaila` as `Knez Mihailova`
  and the reverse (`app/Search/princelyStreets.ts`, #243).
- Villages addressed by number only (empty street) become one document named after the village.
- `n_addr` counts points with a house number, the ones Tier 2 stores. A street from a street source
  alone (Great Britain) has `n_addr: 0` and is answered at street level; the source's other-language
  name (`street_alt`) joins `name_alt`, and a bilingual locality (`Barri / Barry`) is each of its
  halves as well.
- Documents are aggregated in passes over ranges of document id (`documentPasses`), at most about
  150,000 documents or 2 million rows a pass: the per-document lists and modes are held in memory by
  DuckDB, which cannot spill them, and Great Britain's 880,000 street documents in one pass need more
  than the 2 GB a DuckDB process is allowed. The ranges are read in order, so the output is the same.
- Shards: `na-us`, `na-other`, `eu-west`, `eu-central`, `eu-north`, `eu-south`
  (`SHARDS` in `app/Data/Clustering.ts`). A shard is its countries' zstd files concatenated in
  country order; its content hash is the SHA-256 over the countries' uncompressed content hashes,
  so an unchanged shard keeps its hash, and fixed-size zstd frames keep its bytes identical too.
- Counts per country go to `CountryCoverage`, shards to `BuildArtifact` with their content hash.

## Other names of a street (#391)

People write `Ulica Ljudevita Gaja` for Gajeva ulica, `Lighthouse Rte` for Highway 3 and `Via Roma` for
Corso Roma. The register has one name and the other found nothing. The houses prove that both are one
street: when businesses (S48) give the numbers 21, 23 and 40 on one name exactly where the register has them
on another, the street is found by both, and shown by its own.

- **Enough houses.** A business counts for a house of its number within 45 m. Three numbers prove a name,
  two do when both names share their telling word (`Bušićeva`, `Ulica Brune Bušića`), and they must be 60%
  of that name's houses in the town.
- **Left alone.** A name the town has a street of, and the town's own name.
- **Doubtful streets.** One that collects five or more unrelated names, on more houses than businesses give
  its own, has a wrong name in the register. It gets none, and `report.json` and the log list it.

## Streets without addresses (#270)

A street is in the index because an address point names it. Several states publish hardly any under
terms we may use, so release `2026-12-13.2` had no street in Las Vegas, Detroit, Jackson, Manchester
or Honolulu. The same Census file the address ranges come from names every US street edge that has
house numbers. After a build's US sources are staged, and before they are conflated,
`StageStreetGapsJob` stages the edges whose street no address names.

- **Covered.** An edge is left out when address points give its street, under any of the names the
  Census lists it by: the same name in the same ZIP code; the same name within about 1.5 km, also where
  only one of them has a street type or a compass word, or writes a numbered road in another order
  (`E 475 N`, East County Road 475 North); or, with a house within about 200 m, the same name with
  another type, a space or one letter (`Harvard St`, Harvard Avenue, #490; a court or terrace is no
  other type of a street), or a road known by its number alone. When in doubt it is left out, since the same street twice in a list is worse than one
  missing.
- **Types.** Some registers leave the type out of a street's name: `Brommer` for Brommer Street. Where
  the Census knows one street of that name near it, with one type, rows at the register's own outermost
  houses carry the whole name (record id `type-…`), and conflation joins the two (#480). Where the Census
  has the bare name too, or two types of it, or a register of the town has another type, the name stays.
- **Rows.** One per edge, at its middle, without a number, from the source `tiger-us`. A street gets
  the name people use (`Boulder Rd`) and is also found by its road number (`State Hwy 582`). Its city
  is the municipality or census-designated place the edge lies in, and otherwise its ZIP code stands
  in, as for an address whose register names no city.
- **After that** they are street-only rows like Great Britain's (#26): one document per street with
  `n_addr: 0`. The edge's ranges join its document, so a house number on it is found as
  `interpolated`.
- **Report.** `tiger/country=US/street-gaps.json`: edges, how many an address covers, how many are
  left, how many streets got their type, how many of those lie in a place, and the SHA-256 of every file it was made from. The step
  runs again when one of them changes.

Tried on 2026-12-24 with four counties of TIGER/Line 2025 against the streets of release
`2026-12-13.2`: 100% of the named edges in Hinds County, Mississippi (Jackson) had no street there,
37.6% in Catron County, New Mexico, 4.4% in Durham County, North Carolina, and 3.7% in Jefferson
County, Colorado, most of those highways.

Mexico has the same step from another source (#389). In new neighbourhoods INEGI's address register has
no street yet, while its directory of businesses (S87) has the street, a number and a point. A street is
left out when the register has its name within about 2 km, whatever the kind (`Calle`, `Avenida`), or a
name within about 160 m that differs by a letter or a missing word (`Yavaros` and `Yabaros`, `Morelos` and
`José María Morelos`). One among streets the register does have needs two houses. It gets the town of the
nearest address; its houses are joined later, as on every other street (`app/Data/BusinessHouses.ts`).

Canada, Spain, Italy and Portugal take such streets from Overture's places (#390, S48).
People type those addresses, so more is asked: two numbers in two places, a name that says what kind of
street it is, no street of that name in the town, none within about 500 m that shares its telling word
(`Primeiro de Maio` and `1 de Maio`), and at most 30% of its houses where the register has the same number
on another street: that is another name of its street (#391). A short kind is written out (`R. Robalo
Gouveia` is Rua Robalo Gouveia).

## US address ranges (#28)

The Census Bureau's TIGER/Line ADDRFEAT files give every US street edge a from and to house
number, a parity and a ZIP code for each side. They are what interpolation (#146) works from where
no address point exists. Licence row S34: a US federal work. Credit "U.S. Census Bureau,
TIGER/Line"; interpolated results must say so; "TIGER" never names a MapsHQ product or plan.

A build runs this itself: the `ranges` step (`BuildRangesJob`), after a country is clustered and
before its address store. Only the United States have a range source; other countries pass the step
at once. The command runs the same work alone:

```bash
buddy maps:tiger --release 2026-11-18.0 --states DC,MD   # one or more states
buddy maps:tiger --release 2026-11-18.0                  # every state and territory, 3,227 counties
buddy maps:tiger --release 2026-11-18.0 --join-only      # join again after the US is reclustered
```

- **Vintage.** `config.mapshq.build.tigerVintage` (`MAPS_TIGER_VINTAGE`, default `2026`) or
  `--vintage`. It is recorded as a `SourceRelease` of the `tiger-us` source, whose URL is the
  vintage's ADDRFEAT directory. The command refuses while that source is blocked.
- **Downloads.** One zip per county, listed from the vintage's directory and kept under
  `<build dir>/sources/tiger/<vintage>/addrfeat/` between builds. A file already there is not fetched again,
  and a new one is renamed into place only once complete. What arrives has to be a zip: the Census
  server's firewall answers some names it lists with a "Request Rejected" page and status 200. A file
  refused twice is taken from the vintage before, warned about, and that vintage is recorded on the
  build as well.
- **Staging** (`app/Data/TigerRanges.ts`, `tiger/country=US/ranges-staged.parquet`). Each numbered
  side of each record becomes one row, with its state, county, ZIP code, parity (`odd`, `even` or
  `all`, from the parity code or from the two numbers) and the line's end points. A range written
  high to low is turned round, together with its end points, so `from_hn` always belongs to the
  `start` point. The match key is `usStreetMatcher`: `canonicalText` under the US profile, so `N Main
  St` meets `North Main Street`, with one spelling for a number, so `5th Ave` meets New York City's
  `5 Avenue` and `CR 210` meets `County Road 210`. Dropped and counted in the report: sides with no street name, sides with a
  number of ten digits, and sides without a line. A side whose numbers
  are in two parts that begin alike (`94-432` to `94-498` in Hawaii, and Queens) runs over the
  second, with the first in `prefix`. One that cannot be counted (`100A`) is kept as an edge that
  numbers 0 to 0: it gives no range, but its street is there (#493).
- **Join** (`tiger/country=US/ranges.parquet`). Needs the build's clustered US addresses, whose
  street ids are final. Each range of an edge side is kept once, whatever its names, and joined to the street
  with the same match key and ZIP code. Where several streets qualify, the nearest one to the edge's midpoint wins. A range that finds none
  takes the street of its name with a point within 300 m (`SAME_STREET_M`, `by_place`), since many
  address points carry no ZIP code or the one across the road. An
  edge that a street without addresses was made from (#270) belongs to that street. The street names are keyed in Bun and handed to DuckDB, never folded in SQL.
- **Conflicts.** For each joined range, the address points it covers (in the range, same parity)
  are compared with where interpolation along the edge would put them. A range with a point more
  than 150 m off (`CONFLICT_RADIUS_M`) is flagged `conflict`, with its `points` and `conflicts`
  counts, and is not served when more than a quarter of its points are off (`CONFLICT_SHARE`).
- **Served.** The address store takes a range (`served`) when it joined a street, its points do not refute it,
  it is no longer than `config.mapshq.resolve.maxInterpolationGapMeters` (or up to 800 m, in `pieces`, once two
  address points lie where it puts them), and it covers numbers the
  street's own points leave open: before the first point of its parity, after the last, or between
  two points too far apart to interpolate. A served range places a number as `interpolated` with
  `accuracy: 'range'` and credits `tiger-us`; it is never counted or listed as an address.
- **Report.** `tiger/country=US/report.json`: counties, sides read, staged and dropped by reason,
  then for the join the share of ranges with a ZIP code that found a street (`joinRate`), the same for
  each state (`states`), how many were found by their place and how those agree with the points they
  cover (`byPlace`), and the
  share of ranges with points that conflict (`conflictRate`), and how many are `served`, with the
  SHA-256 of the clustered addresses it was joined against. Only ranges staged for every state are
  reused by a build.

## House numbers from business addresses (#322)

Great Britain, Bavaria and parts of the United States have streets in the build and no houses: no
open register has them. Overture's places theme gives the street address and the position of
millions of businesses, and where a register has the same house the two agree. Measured on
2026-12-16.0, one business in eight:

| Country | Compared | Median distance | 90% within | Within 150 m |
|---|---:|---:|---:|---:|
| US | 1,087,942 | 13 m | 80 m | 94.9% |
| DE | 371,211 | 7 m | 32 m | 97.8% |
| FR | 206,398 | 8 m | 64 m | 95.2% |
| CA | 96,372 | 27 m | 156 m | 89.5% |
| NL | 64,832 | 2 m | 34 m | 97.2% |
| MX | 28,002 | 14 m | 695 m | 79.1% |

The `businesses` step reads the number, the street and the point of every business, and nothing else
about it: no name, phone, website or category. Records Foursquare contributed to are left out. Closed
businesses count, and so do those Overture is unsure of (#382): in six countries with a complete
register, 95 to 99% of the numbers of closed ones exist and 94% or more lie within 150 m, and those of
low confidence do as well as the rest. Then:

- The match key is the search's fold of the name. Where `app/Data/LooseStreets.ts` (#408) has rules for the
  country it also leaves out articles and titles and reads short forms: `C. Real` is Calle Real, `Rua de
  Timor` Rua Timor, `Ul. Kneza Miloša` Kneza Miloša, `NS-6` Highway 6. The kind of street stays,
  except the ordinary one where people leave it out: `ul. Mokra` is Mokra in Poland, `San Gonzalo` Calle San
  Gonzalo in Mexico. First names go the same way in Poland, Slovakia, Czechia, Estonia,
  Croatia and Serbia: `J. Kráľa` is Janka Kráľa, and `Starčevićeva` Ante Starčevića.
- A business belongs to the nearest street of its match key: within 300 m of a house of that street,
  or within 1 km of the point of a street without houses. It never makes a street, a town or a
  postcode.
- One that names no kind of street and is on no street of its key belongs to the only street of that name near:
  `Pólvora 10` to Privada Pólvora. Only within 300 m of a house of that street, with no other kind of street of the name
  within 1 km, and in the countries where that agreed with the register nearly as often as the whole key (`BARE_NAMES`).
- A road of Great Britain reaches as far as OS Open Names says (`app/Data/RoadExtents.ts`, #409): a
  business belongs to the road whose extent it lies in or is nearest to, up to 300 m away. Of two extents
  around one business, the road with the nearer middle. The street document's `bbox` is that extent too.
- Where the street has a register's house within 300 m, the register speaks. The business is only
  compared with it, for the report.
- Unless the register has gaps there (#408): where it knows fewer than 80% of at least 20 numbers that
  businesses give on its streets, in an area of a twentieth of a degree, they add the ones it lacks. The
  report's `gapHouses` and `gapAreas` count them.
- A register's `12A` or `5-7` counts as a 12 or a 5, and both halves of a Czech or Slovak `1234/5` count.
- Businesses at one number become one point. A number whose businesses lie apart is left out.
- A country takes none when fewer than 85% of at least 500 known houses lie within 150 m of the
  register's. By the table above, that is Mexico.

In the United Kingdom the step also reads the food hygiene register (#380, `app/Data/FoodRegister.ts`,
S85): number, street and position of the premises the Food Standards Agency lists, snapshot from
`MAPS_FOOD_REGISTER_VERSION`. Of 207,000 houses that businesses have too, 96% lie within 150 m. Where
both have a house, the register's point is taken. Its lines often run the street and the town
together (`Church Street Ladybank Cupar Fife`), so each has several readings, and the longest one
that is a street near is the street. Of 300 real British addresses the build's houses held 105 from
open businesses alone, 130 with the register, and 137 with every business.

In Mexico it reads the directory of economic units (#383, `app/Data/MexicanBusinesses.ts`, S87),
snapshot from `MAPS_DENUE_VERSION`: 2.3 million houses. INEGI's addresses have the streets, but half
of them no number, so an official list also adds the numbers missing on a street that has houses.
The kind of the street is tried as written and then as any other, since the two often differ
(`Calle`, `Avenida`). Each list is compared with the register on its own.

The address store keeps such a point as `parcel`, its approximate placement, so an answer says
`interpolated` and never `rooftop`, and a number between two of them is estimated like any other.
`report.json` has the counts. One place in 32, by the hash of its id, is never read here:
`bench:recall` (#319) asks for those, and would measure the data against itself otherwise.

## Streets from business addresses (#323)

Sweden, Hungary, Romania, Bulgaria, Ireland, Cyprus and Malta have no open register (see
[the countries without one](europe-gaps.md)), so there is no street a business could join. For
these seven the `business-streets` source (`app/Data/sources/business-streets.ts`) stages the
addresses of businesses as rows of their own. The records and fields it reads are those of #322.
People type these addresses, so they are cleaned first:

- The line must give one number and one name. Parcel numbers, road kilometres, housing blocks and
  business parks are left out. When a building or district comes first, the part after it is read,
  if it says it is a street.
- A name needs a word for a street, or houses with two different numbers.
- Spellings of one street become one by the match key of the search. Abbreviations are written out
  (`u.` is `utca`, `B-dul` is `Bulevardul`), and an initial becomes the name four in five streets
  of the country have there. The spelling with its accents is shown.
- Another name for a town (`Gothenburg`, `Bucharest`) becomes the usual one and still finds it. It
  counts as one when businesses all over the town use it. A suburb's name is used
  in one corner of the town, and stays.
- A Bulgarian street is shown in Cyrillic and a Cypriot one in Greek, and both are found in Latin
  letters too. Cypriots leave the word for a street out as often as not, so `Οδός Γλάδστωνος`,
  `Gladstonos Street` and `Gladstonos` in one town are one street.
- In Cyprus and Malta many write the town after the street without a comma (`187, High Street
  Hamrun`); it is dropped when it is the business's own town.
- A town keeps the number in its name (`1 Decembrie`) and loses what people add to it (`com. Slobozia`,
  `Girne Belediyesi`). A Romanian county is no town. Letters read in the wrong encoding are read back.
- The town need not be one GeoNames knows. Measured on 2026-12-16.0, 96 to 99.8% of the houses lie
  within 20 km of a place of that name. Most of the rest are real: the municipalities Järfälla and
  Tyresö, or an Irish post town that serves half a county. The rule would lose 4,582 houses in Sweden alone.
- A business more than 40 km from the middle of its town, one on a point that is where a geocoder
  gave up (ten different streets at it, #392), and a number whose businesses lie apart, are left out.

Only streets with a business are known this way, so the country's level stays `place`
(`app/Coverage/level.ts`) and its page says what there is. Where one of them gets a register,
the register wins where the two overlap: a business's house is `parcel`, the lowest placement but one,
and where the register's is `parcel` too, as Ireland's is, a business ranks below every register (#396).

## Parts of town in brackets (#378)

Where the villages of a municipality have streets of one name, German registers write the village in
brackets behind the street (`Gartenweg (Lindau)` in Zerbst), and Spanish, Italian, French and
Austrian ones do so now and then. `app/Data/BracketedParts.ts` makes such a street found by its name
alone and by the part like by a town. Brackets that only repeat the town (`Saarstraße (Bitterfeld)`
in Bitterfeld-Wolfen) are not shown. The street's id and its houses stay as they were. Greek brackets
usually mean a side street (`παροδος`) and are left alone, as are the building numbers in Finnish ones.

## Greek street names (#386)

The cadastre writes streets in capitals, which carry no accents: `ΑΓΙΟΥ ΔΗΜΗΤΡΙΟΥ`. Greek needs them
in small letters, so `app/Data/GreekNames.ts` puts them back from a list of words with the accent
that businesses write (`database/data/greek-accents.json`). A word is in the list when at least three
businesses write it and two in three of them agree; any other word stays as it is. About 85% of the
addresses then have every accent. A shortened first name goes in front (`Παπανδρέου Γ.` is `Γ. Παπανδρέου`).
Only the name shown changes: search ignores accents, and the street keeps its id.

`bun scripts/greek-accents.ts` makes the list from Overture's places (licence row S48, without
Foursquare's records). Raise `CLUSTERING_VERSION` with a new list.

## Portuguese street names (#413)

The register leaves most small words out: `Avenida Liberdade`, `Rua Igreja`. `app/Data/PortugueseNames.ts`
shows Avenida da Liberdade and Rua da Igreja, from a list of names that at least three businesses give
and 60% of them write with the same words (`database/data/portuguese-names.json`). A word is only
added; a name the register has another one in stays. A date gets its `de` without the list.
Only the name shown changes: search leaves these words out in Portugal, and the street keeps its id.

`bun scripts/portuguese-names.ts` makes the list from Overture's places (licence row S48, without
Foursquare's records) and prints how well it does on areas it was not made from. Raise
`CLUSTERING_VERSION` with a new list.

## Accents in Spain, France, Portugal and Mexico (#414)

Much of these four registers was kept in capitals without accents on its way: `Calle Jose Garcia`,
`Rue de l'Eglise`. `app/Data/StreetAccents.ts` puts them back from lists of words that at least three
businesses write with the same accents, and 60% of all that write them
(`database/data/street-accents.json`). Spanish, Catalan and Galician have lists of their own, and so
has a Spanish type where Catalan or Galician is spoken: a `Calle` of Barcelona may name a Maria or a
María. An accent is only added. Only the name shown changes, as with Greek.

A few words stay as they are, because they mean something else without the accent: `Rue de la Marche`
is not a market (`TWO_WORDS`).

The other registers are complete. Where one of them has a plain word, it is a name of its own:
Hofackerstraße is not Hofäckerstraße.

`bun scripts/street-accents.ts` makes the lists from Overture's places (licence row S48, without
Foursquare's records) and prints how well they do on postcodes they were not made from. Of the words given an accent there, most
businesses write 95.6% the same way in Spain, 96.9% in France, 97.5% in Portugal and 84.7% in Mexico;
the rest are mostly names people write without theirs, such as `Jose`. Raise
`CLUSTERING_VERSION` with new lists.

## Place names (#29, #149)

GeoNames' main table names a place in English and lists its other names without saying which
language they are in. `app/Data/PlaceNames.ts` reads the languages from `alternateNamesV2`: for each
place, its current names in the country's languages (`CountryProfile`) and English. Historic and
colloquial names are left out. Those names always make the place's 12 alternates, ahead of the
transliterations, so `münchen` finds Munich and `bruxelles` Brussels, and the preferred one per
language is what an answer in that language shows. `buddy maps:sample` skips the download and uses
the untagged names.

## Towns overseas, and towns only addresses name (#419)

GeoNames files Réunion, Martinique, Åland, Puerto Rico and others under a country code of their own,
while their addresses are French, Finnish and American. `app/Data/Territories.ts` lists them: their
towns and villages go to the country of the addresses, in a region of the part's name, and the part
itself is a region there. Where the addresses name no region, the postcode says which streets lie in it
(`974` in La Réunion), so `rue de paris saint-denis réunion` finds the street too.

`app/Data/StreetTowns.ts` compares the towns the release's street files name with the places. A town
on at least five streets, with no place of that name within 20 km of any of them, is one of these:

- **A place by a shorter or longer name.** Weiden in der Oberpfalz is Weiden, Tecámac is Tecámac de
  Felipe Villanueva. The place within 2 km of the town's middle gets the name on top of its own, or
  within 8 km if no street gives that place's own name.
- **A place of its own,** mostly a merged municipality: Corigliano-Rossano, Chemillé-en-Anjou. It
  lies where most of its streets are, in its nearest neighbour's region, and counts two people per house.
- **No town:** counties and districts, `Unincorporated`, numbers, and a name one letter off a known one.
- **The far side of a known one,** which the largest place of that name in the region answers for.

## Countries, regions and districts (#29)

`app/Data/Divisions.ts` writes GeoNames' countries, first-level divisions (`admin1CodesASCII`) and
second-level ones (`admin2Codes`) into `places.jsonl.zst` beside the places, as documents of kind
`country`, `region` and `district`. Overture's divisions are ODbL and stay out of search (licence
rows S28 and S42).

- **Point, box and population.** GeoNames gives a division none of these, so they come from its
  populated places: their population-weighted middle, the box around them and the sum of their
  populations. The box is that of the towns, not the legal border, which `/v1/boundaries` has. A
  section of a city and a numbered arrondissement count in their city. A country's population is
  the country table's. A division without a populated place is left out.
- **Same name as a city.** A region or district whose city has at least half its people is left
  out, because the city answers for it: Berlin, Wien, Paris. Any other keeps its place just below
  the city: New York state under New York City, Los Angeles County under Los Angeles.
- **Districts** are written for the countries with an address profile.
- **Counts.** `places.report.json` counts them under `divisions`, apart from the place counts that
  a country's coverage records.
- **In answers** `placeType` is the kind and `types` takes it. `properties.city` is null, and a
  region is its own `state`. They are never the nearest thing to a point, so reverse geocoding
  and the locality lookups ask for kind `place` alone.

## Importance

Formula version 2, documented at the top of `app/Data/Importance.ts`: capped-log address count,
locality size and road class for streets, population and admin level for places, scaled to an
integer in `[0, 1000000]`. A locality's size is its population: the nearest GeoNames place within 30 km
that goes by one of the street's locality names (`app/Data/Populations.ts`), or its address count times
two where GeoNames has none. On top come the Wikipedia articles about a street (#328), which tell the
Unter den Linden people mean from a longer one: `app/Data/KnownStreets.ts` matches the streets of
`database/data/known-streets.json` by name and place. Refresh the file once or twice a year with
`bun scripts/known-streets.ts`. A formula change bumps `IMPORTANCE_VERSION`, which the shard manifests
record.
