# Germany address coverage: 16 Bundesländer and Bavaria (#25)

Germany publishes official house coordinates (*Hauskoordinaten*) per federal state (*Land*) rather than through a single open federal feed. Fifteen of the sixteen Länder release open data included in Overture `2026-11-18.0`. Bavaria (*Bayern*) sells its house coordinates, so its streets come from its open landscape model, without house numbers.

## Coverage and licence status per Land

Licence rows refer to [docs/legal/data-licences.md](../legal/data-licences.md):

| ISO code | Land | Households (approx.) | Licence row | Licence | Overture | Coverage level |
|---|---|---|---|---|---|---|
| `DE-BW` | Baden-Württemberg | 5,460,000 | S14 | `DL-DE-BY-2.0` | Yes | `rooftop` |
| `DE-BY` | Bayern (Bavaria) | 6,590,000 | S53 | `CC-BY-4.0` (streets; house numbers need S31, counsel pending) | No | `street` |
| `DE-BE` | Berlin | 2,030,000 | S15 | `DL-DE-ZERO-2.0` | Yes | `rooftop` |
| `DE-BB` | Brandenburg | 1,280,000 | S14 | `DL-DE-BY-2.0` | Yes | `rooftop` |
| `DE-HB` | Bremen | 365,000 | S12 | `CC-BY-4.0` | Yes | `rooftop` |
| `DE-HH` | Hamburg | 1,015,000 | S14 | `DL-DE-BY-2.0` | Yes | `rooftop` |
| `DE-HE` | Hessen | 3,150,000 | S15 | `DL-DE-ZERO-2.0` | Yes | `rooftop` |
| `DE-MV` | Mecklenburg-Vorpommern | 860,000 | S12 | `CC-BY-4.0` | Yes | `rooftop` |
| `DE-NI` | Niedersachsen | 4,010,000 | S12 | `CC-BY-4.0` | Yes | `rooftop` |
| `DE-NW` | Nordrhein-Westfalen | 8,940,000 | S15 | `DL-DE-ZERO-2.0` | Yes | `rooftop` |
| `DE-RP` | Rheinland-Pfalz | 2,010,000 | S14 | `DL-DE-BY-2.0` | Yes | `rooftop` |
| `DE-SL` | Saarland | 505,000 | S14 | `DL-DE-BY-2.0` | Yes | `rooftop` |
| `DE-SN` | Sachsen | 2,170,000 | S14 | `DL-DE-BY-2.0` | Yes | `rooftop` |
| `DE-ST` | Sachsen-Anhalt | 1,160,000 | S14 | `DL-DE-BY-2.0` | Yes | `rooftop` |
| `DE-SH` | Schleswig-Holstein | 1,490,000 | S12 | `CC-BY-4.0` | Yes | `rooftop` |
| `DE-TH` | Thüringen | 1,120,000 | S14 | `DL-DE-BY-2.0` | Yes | `rooftop` |

## Addresses per household, release `2026-11-18.0`

Counted on 2026-12-22 straight from Overture: rows with a house number, before conflation. A house
number is one row however many households share the building, so cities of apartment blocks (Berlin,
Hamburg, Bremen) sit far below 1 without missing any. Compare a Land with itself between releases, not
with another. Only Bavaria has none.

| Land | Name | Addresses | Households | Addresses per household |
|---|---|---:|---:|---:|
| `DE-HB` | Bremen | 176,374 | 365,000 | 0.48 |
| `DE-SL` | Saarland | 334,910 | 505,000 | 0.66 |
| `DE-MV` | Mecklenburg-Vorpommern | 516,150 | 860,000 | 0.60 |
| `DE-HH` | Hamburg | 284,792 | 1,015,000 | 0.28 |
| `DE-TH` | Thüringen | 624,958 | 1,120,000 | 0.56 |
| `DE-ST` | Sachsen-Anhalt | 664,459 | 1,160,000 | 0.57 |
| `DE-BB` | Brandenburg | 867,290 | 1,280,000 | 0.68 |
| `DE-SH` | Schleswig-Holstein | 953,358 | 1,490,000 | 0.64 |
| `DE-RP` | Rheinland-Pfalz | 1,404,007 | 2,010,000 | 0.70 |
| `DE-BE` | Berlin | 394,933 | 2,030,000 | 0.19 |
| `DE-SN` | Sachsen | 991,191 | 2,170,000 | 0.46 |
| `DE-HE` | Hessen | 1,630,796 | 3,150,000 | 0.52 |
| `DE-NI` | Niedersachsen | 2,562,469 | 4,010,000 | 0.64 |
| `DE-BW` | Baden-Württemberg | 3,382,566 | 5,460,000 | 0.62 |
| `DE-BY` | Bayern | 0 | 6,590,000 | 0.00 |
| `DE-NW` | Nordrhein-Westfalen | 4,509,504 | 8,940,000 | 0.50 |

## Bavaria (`DE-BY`)

Bavaria's survey (LDBV) sells its house coordinates per object
([price list](https://www.ldbv.bayern.de/produkte/liegenschaftsinformationen/hauskoordinaten.html), read
2026-12-25), so no address there has an open source. Its landscape model, the **ATKIS Basis-DLM**, is
open (CC BY 4.0, S53) and names every road, so Bavaria is served at street level:

- **Source:** `basis-dlm-de-by`, staged by `app/Data/sources/de-by-streets.sql` from the Parquet file
  `prepareBavariaStreets` makes of the state's GeoPackage. The week of 2026-12-20 gives 959,728 stretches
  of 216,120 streets in 2,050 municipalities.
- **Names:** the street's official name, and the municipality its 17-digit street key names, written out
  (`Dillingen a.d.Donau` becomes Dillingen an der Donau). The village or town part around the stretch is
  the `district`, so `Dorfstraße` is found by its village and three streets of one name in one
  municipality are told apart.
- **Hamlets:** a built-up area without any named road is its own street (#486), since its houses are numbered
  under the hamlet's name: `Haidling 2, 85567 Grafing`. About 5,400 are, not counting the edge of a town that
  runs into its neighbour. GeoNames (S30) adds the smaller hamlets and farms the model has no outline of, where
  fewer than three streets are around (`app/Data/Hamlets.ts`).
- **Left out:** car parks, rest areas, bus stations, fairgrounds and climbing routes, which the same
  layers name, and roads in forests that belong to no municipality.
- **What is missing:** house numbers and postcodes (a street takes its postcode from the area it lies in). A search for a house finds its street.
- **Weekly file:** the state serves only the latest week, so the first build of a week keeps its prepared
  copy (`app/Data/KeptSources.ts`, `sources/de-by-streets/<week>/` in the artifacts bucket) and later
  builds read that. Move the pin with `MAPS_DE_BY_STREETS_VERSION`.
- **House numbers later:** the isolated OSM layer (`osm-de-by`, `app/Data/sources/de-by.sql`, S31) stays
  off until counsel clears it. While it is not cleared, `stageCountry()` drops all of its rows. If the
  state opens its house coordinates, they replace it.

## Per-Land measurement and German normalization

- Every build measures each Land's conflated addresses against its Destatis households (`app/Coverage/regions.ts`), keeps the figures on the build and shows them, lowest first, on the public [German coverage page](https://mapshq.org/coverage/de).
- German street normalization is verified in `tests/data/de-coverage.test.ts` and `tests/unit/search/profiles/de.test.ts`:
  - `ß` folds deterministically to `ss` (`Friedrichstraße` ≡ `Friedrichstrasse`),
  - German diacritics (`ä`, `ö`, `ü`) fold consistently in `foldText()`,
  - Abbreviations (`Str.` / `Straße`) and compound street names normalize identically at index time and query time.
