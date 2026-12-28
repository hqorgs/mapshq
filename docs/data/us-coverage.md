# United States address coverage and gap fill (#23)

This document records how MapsHQ ingests United States addresses across Overture, direct USDOT National Address Database (NAD) releases, and Census TIGER/Line ranges, and how per-state coverage gaps are measured.

## Approved and blocked US sources

Every US source is governed by [docs/legal/data-licences.md](../legal/data-licences.md):

| Licence row | Source | Slug(s) | Status | Notes |
|---|---|---|---|---|
| S01 | Overture US NAD snapshot | `overture-us-nad` | Approved with conditions | Courtesy credit + USDOT disclaimer; mailing-list prohibition in terms |
| S02 | Overture US public-domain / CC0 / PDDL county & city registers (MA, LA County, SF, etc.) | `overture-us-public-domain` | Approved | Includes unit-level addresses (e.g. Massachusetts statewide register) |
| S03 | Overture US CC BY 4.0 county & city registers | `overture-us-cc-by` | Approved with conditions | Per-county credit + CC BY 4.0 link |
| S04 | Overture US CA & FL public-record counties | `overture-us-ca-fl-public-record` | Approved with conditions | Counsel question 6 |
| S05 | Overture US Minnesota (MnGeo) | `overture-us-mn` | Approved with conditions | Carry MnGeo disclaimer |
| S06 | Michigan county licence agreements (Allegan, Kent, Muskegon) | `overture-us-mi-counties` | **Blocked** | Revocable / modification reserved; dropped at staging |
| S54 to S59 | Colorado, Oregon, Oakland County MI, Mississippi, New York City, Carson City NV | `overture-us-co`, `-or`, `-mi-oakland`, `-ms`, `-ny-nyc`, `-nv-carson-city` | **Blocked** | One row each; dropped at staging until the owner accepts the publisher's terms, read on 2026-12-25. New York City's are still unread |
| S33 | USDOT National Address Database direct download | `nad-us` | Approved with conditions | Staged by `app/Data/sources/us-nad.sql` with `placement` and `retired` lifecycle columns |
| S34 | US Census TIGER/Line ADDRFEAT ranges, PLACE and ZCTA520 areas | `tiger-us` | Approved with conditions | Address ranges for interpolated fallback (#28), the names of streets no address point names (#270), the town a street lies in (#29), and the ZIP code of an address without one (#362, #407) |
| S35 | OpenAddresses US distributor | per-publisher row required | Approved with conditions | Never ingested under a blanket slug; each state/county needs its own licence row |
| S60 | City of Milwaukee's own address list and parcel map | `us-wi-milwaukee` | Approved with conditions | Staged by `app/Data/sources/us-cities.ts`, see below |
| S61 | Allegheny County, Pennsylvania (Pittsburgh): Property Assessments and Parcel Centroids | `us-pa-allegheny` | Approved | Staged by `app/Data/sources/us-cities.ts`, see below |
| S62 | Olmsted County, Minnesota (Rochester): address points shared through MnGeo | `us-mn-olmsted` | Approved with conditions | Staged by `app/Data/sources/us-cities.ts`, see below |
| S63 | City of Alpharetta, Georgia: address points | `us-ga-alpharetta` | Approved with conditions | Staged by `app/Data/sources/us-cities.ts`, see below |
| S64 | City of Johns Creek, Georgia: address points | `us-ga-johns-creek` | Approved with conditions | Staged by `app/Data/sources/us-cities.ts`, see below |
| S65 | City of Sandy Springs, Georgia: address points | `us-ga-sandy-springs` | Approved with conditions | Staged by `app/Data/sources/us-cities.ts`, see below |
| S66 | DeKalb County, Georgia: address points | `us-ga-dekalb` | Approved with conditions | Staged by `app/Data/sources/us-cities.ts`, see below |
| S67 | Athens-Clarke County, Georgia: address points | `us-ga-athens-clarke` | Approved with conditions | Staged by `app/Data/sources/us-cities.ts`, see below |
| S68 | Ottawa County, Michigan: address points | `us-mi-ottawa` | Approved with conditions | Staged by `app/Data/sources/us-cities.ts`, see below |

## Direct USDOT NAD staging (`us-nad.sql`)

Overture includes a snapshot of the NAD, but strips point-placement precision and lifecycle (`Retired`) metadata and can lag fresh USDOT releases. The direct `us-nad` mapping (`app/Data/sources/us-nad.sql` + `app/Data/sources/us-nad.ts`) preserves both.

USDOT publishes the NAD as one data.transportation.gov dataset (`fc2s-wawr`, "National Address Database (NAD) Text File") whose single file, an 8.5 GB ZIP64 archive compressed with Deflate64, each quarterly compile replaces. A release is named by its compile date, pinned in `MAPS_US_NAD_VERSION` (`config.mapshq.build.usNadVersion`, `2026-09-30`); a build checks the dataset's description first and fails, naming the newer compile, once USDOT has replaced it. The archive is streamed to disk and inflated by 7-Zip (p7zip, declared in `config/deps.ts`).

The mapping keeps:

- **Placement precision:**
  - `Structure - Entrance` → `entrance`
  - `Structure - Rooftop` and other `Structure` values → `rooftop`
  - `Parcel - …`, `Site`, `Property Access` → `parcel` (never promoted to `rooftop`)
  - `Linear Geocode` and interpolated values → `range`
  - Anything else → `unknown`
- **Lifecycle filtering:** a row whose `Lifecycle` is `Retired`, or whose `Expire` date had passed at the compile, sets `retired = true` and is dropped at staging under the `retired` drop reason. Dozens of counties fill `Expire` with one date on every address (1899-12-30, 1900-01-01, 2001-01-01…), so a date before 2000, or one that more than half of a county's rows share, is no expiry: in the 2026-09-30 compile that keeps about 1.14 million addresses, all of Minneapolis among them.
- **Conflation:** Overture's `overture-us-nad` rows are an earlier copy of the same file without its placement or lifecycle, so where `nad-us` is staged conflation leaves the copy out (`COPY_OF` in `app/Data/SourcePriority.ts`) and reports how many rows that was. Overture's county and city registers still take part, and rank above the direct NAD where both state the same placement.

## Coverage per state

Every build measures each state, DC and Puerto Rico: its conflated addresses with a house number
against its housing units (`US_STATE_HOUSING_UNITS`, US Census ACS), in `app/Coverage/regions.ts`. The
figures are kept on the build's `CountryCoverage` row (`regions`), written to `coverage.json`, and shown
lowest first on the public [US coverage page](https://mapshq.org/coverage/us) and in
`GET /api/coverage/us` (`regionCoverage`).

### What Overture gives, release `2026-11-18.0`

Counted on 2026-12-22 straight from the release: rows with a house number, before the licence filter
and conflation, so a build's own figures are lower where a source is blocked and higher where the
direct NAD adds addresses. Unit rows are why some states are above 1.

| State | Name | Addresses | Housing units | Addresses per unit |
|---|---|---:|---:|---:|
| `US-WY` | Wyoming | 233,314 | 277,000 | 0.84 |
| `US-AK` | Alaska | 325,347 | 329,000 | 0.99 |
| `US-VT` | Vermont | 333,610 | 340,000 | 0.98 |
| `US-DC` | District of Columbia | 429,638 | 365,000 | 1.18 |
| `US-ND` | North Dakota | 432,693 | 380,000 | 1.14 |
| `US-SD` | South Dakota | 85,942 | 410,000 | 0.21 |
| `US-DE` | Delaware | 562,288 | 465,000 | 1.21 |
| `US-RI` | Rhode Island | 391,461 | 485,000 | 0.81 |
| `US-MT` | Montana | 644,107 | 530,000 | 1.22 |
| `US-HI` | Hawaii | 0 | 568,000 | 0.00 |
| `US-NH` | New Hampshire | 0 | 650,000 | 0.00 |
| `US-ME` | Maine | 772,684 | 750,000 | 1.03 |
| `US-ID` | Idaho | 363,961 | 805,000 | 0.45 |
| `US-WV` | West Virginia | 1,020,080 | 860,000 | 1.19 |
| `US-NE` | Nebraska | 862,230 | 865,000 | 1.00 |
| `US-NM` | New Mexico | 1,042,194 | 955,000 | 1.09 |
| `US-UT` | Utah | 1,477,180 | 1,230,000 | 1.20 |
| `US-KS` | Kansas | 1,013,293 | 1,295,000 | 0.78 |
| `US-MS` | Mississippi | 1,153,832 | 1,330,000 | 0.87 |
| `US-NV` | Nevada | 28,401 | 1,330,000 | 0.02 |
| `US-AR` | Arkansas | 1,775,957 | 1,390,000 | 1.28 |
| `US-IA` | Iowa | 1,585,872 | 1,440,000 | 1.10 |
| `US-CT` | Connecticut | 1,188,645 | 1,540,000 | 0.77 |
| `US-PR` | Puerto Rico | 0 | 1,595,000 | 0.00 |
| `US-OK` | Oklahoma | 1,483,119 | 1,780,000 | 0.83 |
| `US-OR` | Oregon | 1,941,920 | 1,860,000 | 1.04 |
| `US-KY` | Kentucky | 2,446,675 | 2,030,000 | 1.21 |
| `US-LA` | Louisiana | 539,237 | 2,110,000 | 0.26 |
| `US-AL` | Alabama | 2,937,524 | 2,330,000 | 1.26 |
| `US-SC` | South Carolina | 212,291 | 2,450,000 | 0.09 |
| `US-MN` | Minnesota | 2,273,467 | 2,550,000 | 0.89 |
| `US-MD` | Maryland | 2,608,910 | 2,560,000 | 1.02 |
| `US-CO` | Colorado | 2,750,402 | 2,610,000 | 1.05 |
| `US-WI` | Wisconsin | 2,395,155 | 2,770,000 | 0.86 |
| `US-MO` | Missouri | 1,692,795 | 2,820,000 | 0.60 |
| `US-IN` | Indiana | 3,211,256 | 2,980,000 | 1.08 |
| `US-MA` | Massachusetts | 3,654,445 | 3,040,000 | 1.20 |
| `US-TN` | Tennessee | 3,928,492 | 3,150,000 | 1.25 |
| `US-AZ` | Arizona | 3,708,938 | 3,190,000 | 1.16 |
| `US-WA` | Washington | 3,036,650 | 3,320,000 | 0.91 |
| `US-VA` | Virginia | 3,867,510 | 3,690,000 | 1.05 |
| `US-NJ` | New Jersey | 3,753,595 | 3,810,000 | 0.99 |
| `US-GA` | Georgia | 651,281 | 4,540,000 | 0.14 |
| `US-MI` | Michigan | 859,075 | 4,620,000 | 0.19 |
| `US-NC` | North Carolina | 6,098,284 | 4,870,000 | 1.25 |
| `US-OH` | Ohio | 5,543,918 | 5,290,000 | 1.05 |
| `US-IL` | Illinois | 4,859,575 | 5,460,000 | 0.89 |
| `US-PA` | Pennsylvania | 1,163,148 | 5,810,000 | 0.20 |
| `US-NY` | New York | 6,471,387 | 8,580,000 | 0.75 |
| `US-FL` | Florida | 12,237,284 | 10,320,000 | 1.19 |
| `US-TX` | Texas | 12,089,901 | 12,150,000 | 1.00 |
| `US-CA` | California | 13,611,953 | 14,750,000 | 0.92 |

18 of 52 are under 0.85. New Hampshire, Hawaii and Puerto Rico have no rows at all; Nevada, South Carolina,
Georgia, Michigan, Pennsylvania, South Dakota and Louisiana are under 0.35. Those are where the direct NAD
and approved state or county registers matter most.

### Files looked at for the states without points

Read on 2026-12-25, on the publishers' own pages. OpenAddresses lists all of them, mostly with no licence. A
disclaimer is no permission, so none is ingested. Each needs the publisher's written answer first, and then its
own licence row.

| Publisher | Rows | What its terms say about reuse |
|---|---:|---|
| SEMCOG, metro Detroit, buildings with an address | 1,682,137 | **Granted:** use, reproduce, modify, distribute and publish, royalty-free ([agreement](https://maps-semcog.opendata.arcgis.com/pages/copyright-license-agreement)). To ask: storage by customers, and whether its "all rights reserved" notice has to be in an API answer |
| City of Detroit, base units | 486,886 | Nothing stated; its Terms of Use could not be read |
| Hawaii County | 96,357 | Nothing stated |
| Honolulu | 205,018 | Nothing stated; its geospatial terms are not public |
| Maui County | 77,687 | Nothing stated |
| Kauai County | 30,089 | Nothing stated, and users must indemnify the County |
| New Hampshire GRANIT, parcels | 617,065 | For estimation and planning; the Department of Revenue Administration owns the data |
| Clark County NV (Las Vegas), parcels | 820,050 | Nothing stated on the public service. The paid product may not be passed on without written consent |
| Washoe County NV (Reno) | 268,542 | **Refused:** the data may not be resold, and its licence restricts passing it on |
| Michigan, statewide structure points | unknown | No publisher terms found; the file is said to come from a records request |

### Cities the NAD has no houses in (`us-cities`)

Of the 1,732 US cities with more than 30,000 people, 156 had fewer than 500 addresses around their centre in
Overture 2026-12-16.0, and 15.5 million people live in them: Philadelphia (36), Oklahoma City, Detroit, Las
Vegas, Milwaukee, Honolulu, Corpus Christi and Pittsburgh (none), St. Louis (971). The towns around them are
often covered (#305).

`app/Data/sources/us-cities.ts` stages files such a city publishes itself, one statement and one licence row per
city. Cities replace their files daily, so `MAPS_US_CITIES_VERSION` names a snapshot: the first build that asks
for it takes the files and keeps the result, and later builds read the kept copy. A changed list of cities needs
a new version.

Every build counts the house numbers around the centre of each city of more than 30,000 people, and the release
gate's report names those with fewer than 500 (`app/Coverage/cities.ts`), so a city that drops out is noticed.

| City | Files | Addresses | Position |
|---|---|---:|---|
| Milwaukee | Master Address Index and parcel map, joined on the tax key | 334,198 | On the parcel (`parcel`) |
| Pittsburgh and all of Allegheny County | Property assessments and parcel centroids, joined on the parcel's id | 484,689 | Centre of the parcel (`parcel`) |
| Rochester and all of Olmsted County, MN | The county's address points at MnGeo | 72,925 | Not stated (`unknown`) |
| Sandy Springs, GA | Address points, active ones | 63,004 | Not stated |
| Alpharetta, GA | Address points, active ones on a building | 32,847 | Not stated |
| Johns Creek, GA | Address points, active ones on a building | 32,014 | Not stated |
| DeKalb County, GA (Decatur, Dunwoody, the east of Atlanta) | Address points, without meters, signs and the like | 386,629 | Not stated |
| Athens and all of Clarke County, GA | Address points, active ones | 73,159 | Not stated |
| Holland, Grand Haven and all of Ottawa County, MI | Address points with a number | 147,342 | Not stated |

Read on 2026-12-25 and left out: Philadelphia ("Commercial use is prohibited" without written permission), Johnson
County KS (Overland Park, Olathe), Charleston County SC and Lehigh County PA refuse this use. Oklahoma City's policy
sets "no restrictions on use or reuse", while the note on its address file says it is not meant to be downloaded; it,
Madison and Henderson need the city's written answer. Corpus Christi and Plano are in Texas' parcel files, which are
CC0, but their download answered 403. Most other cities state no licence at all.

Read on 2026-12-27 and left out as well:

- **Savannah** and Chatham County, GA: SAGIS publishes no address points. Its Parcel Digest 2025 (125,326 parcels, with
  the address of each in fields of its own) is "Available for public use and download". That does not say whether
  the data may be passed on or used in a paid service, so it needs [SAGIS](https://www.arcgis.com/sharing/rest/content/items/4468534af02640768b2038f0c2d080d8?f=json)'s
  written answer. The file also names owners, who would have to stay out.
- **Shreveport**, LA: no address points and no licence found. The [city's GIS page](https://www.shreveportla.gov/2776)
  has a disclaimer only, and its [road file](https://www.arcgis.com/sharing/rest/content/items/ac58e71bcbab490ca183c91aee80364f?f=json)
  is "for viewing only".
- **Columbia**, SC: Richland County offers its GIS data "for purchase subject to a data licensing agreement"
  ([county GIS page](https://www.richlandcountysc.gov/Property-Business/Mapping-and-Records/Geographic-Information-Systems)).
- **Warren** and **Sterling Heights**, MI: Macomb County's open data portal has eight datasets, no address points among
  them, and its [parcels](https://www.arcgis.com/sharing/rest/content/items/e073e8402b3544628d684719c5cd79d1?f=json)
  state no licence. SEMCOG's buildings with addresses (above) cover both cities.
- **Lafayette**, LA: the city-parish government publishes 117,021
  [address points](https://www.arcgis.com/sharing/rest/content/items/168fed59d2134c6b90313769ea94af4a?f=json) with no
  licence. Its [disclaimer](https://www.lafayettela.gov/business-development/maps-and-gis/disclaimer/) rules out any
  warranty and says nothing about reuse, so it needs the city's written answer.

With these, the terms of the 25 largest cities without houses are on record. Counted again on 2026-12-27 with Puerto
Rico, which the register does not cover at all: 165 of 1,742 cities.

### Rows that name only a state

24.0M of the 126.2M US rows (all 1.7M of Missouri's but 17,000, and 2.5M of North Carolina's 6.1M) carry a
single address level, the state. Staging takes it for the region; the city is the row's postal city,
which 18.7M of them have. A street with neither is keyed by its postcode's area or a map cell and shows
the municipality its addresses lie in ([pipeline.md](pipeline.md)).

Any additional state or county source added beyond `nad-us` must:

1. Have its publisher licence read and recorded as a new row in `docs/legal/data-licences.md`.
2. Receive its own `DataSource` slug in `database/data/coverage-matrix.json`.
3. Add a dedicated SQL mapping in `app/Data/sources/us-<state>.sql` (or use the licence-filtered OpenAddresses mapping in #24).

## The town an address is shown with

The key of a street uses the register's town, so an id never depends on this. What is shown is chosen by
`shownTown` and `knownTown` in `app/Data/PostTowns.ts` (#314, #374): the register's town, unless it is a county, a township
or a borough; then its post town, then the ZIP code's town. Some words are taken off a name that
GeoNames knows no place by near the street:

- what the town is in law: `Vienna Town` and most of Virginia, `St George City` and `Herriman Town` in Utah,
  `St. George city` in Louisiana;
- the part or the post office of the ZIP code's town: `Mesa Falcon Field`, `Laveen Annex`.

A name that is known, or is the ZIP code's own town, stays: Salt Lake City, Charles Town, Teton Village.

On trial build `2026-12-16.15` that renames 525 pairs of a town and a ZIP code, with 528,655 addresses.
Streets are still found by the register's name.

## Streets without address points

A state without open address points still has its streets: the names of the Census Bureau's street
edges fill in every street no address names, at street level, and their address ranges place a house
number on them as `interpolated` ([pipeline.md](pipeline.md#streets-without-addresses-270), #270). They
are not addresses and are not counted in the table above.

## Interpolated fallback

Where neither Overture nor direct NAD carries a house point, the build's `ranges` step (#28) joins TIGER/Line `ADDRFEAT` address ranges to the US streets and writes the ones that fill a gap into the address store, so `/v1/suggest` and `/v1/search` return interpolated coordinates marked with `confidence: 'interpolated'`.

Measured on Washington DC (Overture 2026-11-18.0, TIGER/Line 2026, addresses hidden from the store and then looked up):

| Hidden | Looked up | Placed without ranges | Placed with ranges | Range error, median and p95 |
|---|---:|---:|---:|---:|
| One number in five | 28,142 | 90.3% | 98.4% | 44 m, 104 m |
| The top fifth of each street's numbers | 27,210 | 0% | 89.2% | 46 m, 102 m |

"Placed" means better than the street's centre. 97.2% of the ranges with a ZIP code joined a street, 2.4% of those with address points conflicted with them, and the 12,730 served ranges made the store 10% larger. Points the store does have still place their neighbours far better (2 m median), which is why a range is used only where they do not reach.
