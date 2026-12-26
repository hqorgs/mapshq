# European gap countries: Ireland, Sweden, Hungary, Romania, Bulgaria, Cyprus, Malta (#27)

Eight European launch countries had no address dataset in Overture `2026-11-18.0`. **Greece** has an open one, the Hellenic Cadastre's addresses, and is staged from it ([OpenAddresses in Europe](./openaddresses-europe.md)). The other seven, **Ireland (IE)**, **Sweden (SE)**, **Hungary (HU)**, **Romania (RO)**, **Bulgaria (BG)**, **Cyprus (CY)** and **Malta (MT)**, stay at place level. In all seven a build also has the streets and houses where a business has its address ([Streets from business addresses](pipeline.md#streets-from-business-addresses-323)). This document records the national registers looked at for each and why they are not staged.

## Country-by-country evaluation

| Country | National address/postcode register | Licence / access status | Launch coverage | Next path |
|---|---|---|---|---|
| **Ireland (`IE`)** | GeoDirectory (An Post / Tailte Éireann) & Eircode | Commercial licence only; Eircode database requires per-lookup/annual fees with redistribution restrictions. Tailte Éireann open datasets cover townlands/electoral divisions, not bulk addresses. | `place` (GeoNames S30) | `osm-ie` isolated layer (`app/Data/sources/osm-gap.sql`, S31) once counsel clears ODbL isolation |
| **Sweden (`SE`)** | Lantmäteriet *Belägenhetsadress Nedladdning, vektor* (about 3.7 million addresses with positions, GeoPackage over a STAC API) | Free since 2025, but not open to everyone: the [product page](https://geotorget.lantmateriet.se/geodataprodukter/belagenhetsadress-nedladdning-vektor-api) (read 2026-12-26) asks for a legal review of each order, under terms for products that hold personal data. The data may be used only for the purpose stated in the application and approved. | `place` (GeoNames S30) | The owner applies at Geotorget for use in a public geocoder and reads the decision; otherwise `osm-se` (S31) |
| **Hungary (`HU`)** | Central Address Register (*KCR*) / Lechner | Commercial/restricted bulk access; no open CC BY / CC0 national bulk address download. | `place` (GeoNames S30) | `osm-hu` isolated layer (S31) once counsel clears |
| **Romania (`RO`)** | RENNS (ANCPI National Electronic Register of Street Nomenclature) | Municipal submissions are incomplete and bulk download lacks a clear commercial open-data licence across all UATs. | `place` (GeoNames S30) | `osm-ro` isolated layer (S31) once counsel clears |
| **Bulgaria (`BG`)** | Cadastre agency (AGKK), [open data](https://kais.cadastre.bg/bg/OpenData): one ZIP of buildings per settlement, renewed monthly, with street, house number and outline. Owners are in files of their own. | Published as open data without a login and without conditions; under the [regulation on reuse](https://pitay.government.bg/documents/naredba-za-standartnite-usloviya-za-povtorno-izpolzvane-na-informaciya), article 3(2), such data "may be used without conditions and restrictions". The portal's general terms, which forbid commercial use, bind registered clients of its paid services. The site refuses a server's requests (403), and there is no file of the whole country. | `place` (GeoNames S30) | Ask the agency for a bulk copy or for access from the build machine, and for its licence in writing (#355) |
| **Cyprus (`CY`)** | Department of Lands & Surveys (DLS) | An open file exists (data.gov.cy, CC BY 4.0) but has no house numbers and covers about 4% of the country. | `place` (GeoNames S30) | Watch data.gov.cy for a complete file with house numbers |
| **Malta (`MT`)** | Planning Authority Malta | View-only / portal lookup; no open bulk address download with commercial redistribution licence. | `place` (GeoNames S30) | Monitor EU HVD release |

## Isolated OSM gap layer (`osm-gap.sql`)

`app/Data/sources/osm-gap.sql` and `app/Data/sources/osm-gap.ts` implement the staging mapping for `osm-gb`, `osm-ie`, `osm-se`, `osm-hu`, and `osm-ro` under licence row S31 ([docs/legal/data-licences.md](../legal/data-licences.md)):

- Every slug starts with `status: 'counsel'` in `database/data/coverage-matrix.json`, so `stageCountry()` drops 100% of rows until counsel approves S31.
- Once approved, conflation (#33) never merges or deduplicates OSM rows with any non-OSM dataset, preserving the ODbL Derivative Database boundary.
- Meanwhile, `database/data/coverage-matrix.json` and the public `/coverage` page accurately list all seven countries at `place` level (GeoNames S30).
