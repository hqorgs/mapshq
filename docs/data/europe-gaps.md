# European gap countries: Ireland, Sweden, Hungary, Romania, Bulgaria, Cyprus, Malta (#27)

Eight European launch countries had no address dataset in Overture `2026-11-18.0`. **Greece** has an open one, the Hellenic Cadastre's addresses, and is staged from it ([OpenAddresses in Europe](./openaddresses-europe.md)). The other seven, **Ireland (IE)**, **Sweden (SE)**, **Hungary (HU)**, **Romania (RO)**, **Bulgaria (BG)**, **Cyprus (CY)** and **Malta (MT)**, stay at place level. In Ireland, Sweden, Hungary, Romania and Bulgaria a build also has the streets and houses where a business has its address ([Streets from business addresses](pipeline.md#streets-from-business-addresses-323)). This document records the national registers looked at for each and why they are not staged.

## Country-by-country evaluation

| Country | National address/postcode register | Licence / access status | Launch coverage | Next path |
|---|---|---|---|---|
| **Ireland (`IE`)** | GeoDirectory (An Post / Tailte Éireann) & Eircode | Commercial licence only; Eircode database requires per-lookup/annual fees with redistribution restrictions. Tailte Éireann open datasets cover townlands/electoral divisions, not bulk addresses. | `place` (GeoNames S30) | `osm-ie` isolated layer (`app/Data/sources/osm-gap.sql`, S31) once counsel clears ODbL isolation |
| **Sweden (`SE`)** | Lantmäteriet *Belägenhetsadresser* | Historically fee-bearing/restricted; EU High-Value Datasets (HVD, Reg. 2023/138) opens Geospatial addresses under CC BY 4.0 / CC0, with phased API/bulk rollout by Lantmäteriet. | `place` (GeoNames S30) | Adopt Lantmäteriet HVD bulk feed once stable CC0/CC BY 4.0 download is published; otherwise `osm-se` (S31) |
| **Hungary (`HU`)** | Central Address Register (*KCR*) / Lechner | Commercial/restricted bulk access; no open CC BY / CC0 national bulk address download. | `place` (GeoNames S30) | `osm-hu` isolated layer (S31) once counsel clears |
| **Romania (`RO`)** | RENNS (ANCPI National Electronic Register of Street Nomenclature) | Municipal submissions are incomplete and bulk download lacks a clear commercial open-data licence across all UATs. | `place` (GeoNames S30) | `osm-ro` isolated layer (S31) once counsel clears |
| **Bulgaria (`BG`)** | GRAO / Cadastre KAIS | Fee-bearing / restricted redistribution; not open for paid geocoding APIs. | `place` (GeoNames S30) | Monitor EU HVD release |
| **Cyprus (`CY`)** | Department of Lands & Surveys (DLS) | An open file exists (data.gov.cy, CC BY 4.0) but has no house numbers and covers about 4% of the country. | `place` (GeoNames S30) | Watch data.gov.cy for a complete file with house numbers |
| **Malta (`MT`)** | Planning Authority Malta | View-only / portal lookup; no open bulk address download with commercial redistribution licence. | `place` (GeoNames S30) | Monitor EU HVD release |

## Isolated OSM gap layer (`osm-gap.sql`)

`app/Data/sources/osm-gap.sql` and `app/Data/sources/osm-gap.ts` implement the staging mapping for `osm-gb`, `osm-ie`, `osm-se`, `osm-hu`, and `osm-ro` under licence row S31 ([docs/legal/data-licences.md](../legal/data-licences.md)):

- Every slug starts with `status: 'counsel'` in `database/data/coverage-matrix.json`, so `stageCountry()` drops 100% of rows until counsel approves S31.
- Once approved, conflation (#33) never merges or deduplicates OSM rows with any non-OSM dataset, preserving the ODbL Derivative Database boundary.
- Meanwhile, `database/data/coverage-matrix.json` and the public `/coverage` page accurately list all seven countries at `place` level (GeoNames S30).
