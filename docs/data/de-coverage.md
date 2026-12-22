# Germany address coverage: 16 Bundesländer and Bavaria (#25)

Germany publishes official house coordinates (*Hauskoordinaten*) per federal state (*Land*) rather than through a single open federal feed. Fifteen of the sixteen Länder release open data included in Overture `2026-11-18.0`; Bavaria (*Bayern*) does not yet publish free-to-redistribute house coordinates under an open licence compatible with Overture.

## Coverage and licence status per Land

Licence rows refer to [docs/legal/data-licences.md](../legal/data-licences.md):

| ISO code | Land | Households (approx.) | Licence row | Licence | Overture | Coverage level |
|---|---|---|---|---|---|---|
| `DE-BW` | Baden-Württemberg | 5,460,000 | S14 | `DL-DE-BY-2.0` | Yes | `rooftop` |
| `DE-BY` | Bayern (Bavaria) | 6,590,000 | S31 | `ODbL-1.0` (isolated OSM gap layer, counsel pending) | No | `place` (until S31 clears) |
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
with another. Only Bavaria is absent.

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

## Bavaria (`DE-BY`) status

- **Official Bavarian surveying agency (LDBV / OpenData Bayern):** LDBV publishes open geodata (DOP, ALKIS Flurstücke, Verwaltungsgebiete) under `CC-BY-4.0`, but official *Amtliche Hauskoordinaten* (HK-DE) remain fee-bearing for commercial redistribution in Bavaria, unlike the other 15 Länder.
- **Isolated OSM gap layer (`app/Data/sources/de-by.sql`):** MapsHQ declares `osm-de-by` under S31 (`status: 'counsel'`). While `osm-de-by` remains blocked/counsel, `stageCountry()` drops 100% of its rows automatically and `database/data/coverage-matrix.json` honestly lists Bavaria at `place` coverage. Once counsel clears S31 (or LDBV releases open HK-DE under CC BY 4.0), flipping the source status activates Bavarian staging while conflation (#33) keeps OSM strictly isolated from the 15 Overture Länder.

## Per-Land measurement and German normalization

- Every build measures each Land's conflated addresses against its Destatis households (`app/Coverage/regions.ts`), keeps the figures on the build and shows them, lowest first, on the public [German coverage page](https://mapshq.org/coverage/de).
- German street normalization is verified in `tests/data/de-coverage.test.ts` and `tests/unit/search/profiles/de.test.ts`:
  - `ß` folds deterministically to `ss` (`Friedrichstraße` ≡ `Friedrichstrasse`),
  - German diacritics (`ä`, `ö`, `ü`) fold consistently in `foldText()`,
  - Abbreviations (`Str.` / `Straße`) and compound street names normalize identically at index time and query time.
