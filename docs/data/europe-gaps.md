# European gap countries: Ireland, Sweden, Hungary, Romania, Bulgaria, Cyprus, Malta (#27)

Eight European launch countries had no address dataset in Overture `2026-11-18.0`. **Greece** has an open one, the Hellenic Cadastre's addresses, and is staged from it ([OpenAddresses in Europe](./openaddresses-europe.md)). The other seven, **Ireland (IE)**, **Sweden (SE)**, **Hungary (HU)**, **Romania (RO)**, **Bulgaria (BG)**, **Cyprus (CY)** and **Malta (MT)**, stay at place level. In all seven a build also has the streets and houses where a business has its address ([Streets from business addresses](pipeline.md#streets-from-business-addresses-323)). This document records the national registers looked at for each and why they are not staged.

## Country-by-country evaluation

| Country | National address/postcode register | Licence / access status | Launch coverage | Next path |
|---|---|---|---|---|
| **Ireland (`IE`)** | GeoDirectory (An Post / Tailte Éireann) & Eircode | Commercial licence only; Eircode database requires per-lookup/annual fees with redistribution restrictions. Its valuation list of commercial property is open (CC BY 4.0) and used since #381: 156,000 addresses with a point. Tailte Éireann's other open datasets have no addresses, and its open building and road files have neither names nor numbers. Its placenames gazetteer (S82, CC BY 4.0) has every town and townland, and is used (#356). | `place` (GeoNames S30, gazetteer S82) | `osm-ie` isolated layer (`app/Data/sources/osm-gap.sql`, S31) once counsel clears ODbL isolation |
| **Sweden (`SE`)** | Lantmäteriet *Belägenhetsadress Nedladdning, vektor* (about 3.7 million addresses with positions, GeoPackage over a STAC API) | Free since 2025, but not open to everyone: the [product page](https://geotorget.lantmateriet.se/geodataprodukter/belagenhetsadress-nedladdning-vektor-api) (read 2026-12-26) asks for a legal review of each order, under terms for products that hold personal data. The data may be used only for the purpose stated in the application and approved. | `place` (GeoNames S30) | The owner applies at Geotorget for use in a public geocoder and reads the decision; otherwise `osm-se` (S31) |
| **Hungary (`HU`)** | Central Address Register (*KCR*) / Lechner | Commercial/restricted bulk access; no open CC BY / CC0 national bulk address download. | `place` (GeoNames S30) | `osm-hu` isolated layer (S31) once counsel clears |
| **Romania (`RO`)** | RENNS (ANCPI National Electronic Register of Street Nomenclature) | Municipal submissions are incomplete and bulk download lacks a clear commercial open-data licence across all UATs. | `place` (GeoNames S30) | `osm-ro` isolated layer (S31) once counsel clears |
| **Bulgaria (`BG`)** | Cadastre agency (AGKK), [open data](https://kais.cadastre.bg/bg/OpenData): one ZIP of buildings per settlement, renewed monthly, with street, house number and outline. Owners are in files of their own. | Published as open data without a login and without conditions; under the [regulation on reuse](https://pitay.government.bg/documents/naredba-za-standartnite-usloviya-za-povtorno-izpolzvane-na-informaciya), article 3(2), such data "may be used without conditions and restrictions". The portal's general terms, which forbid commercial use, bind registered clients of its paid services. The site refuses a server's requests (403), and there is no file of the whole country. | `place` (GeoNames S30) | Ask the agency for a bulk copy or for access from the build machine, and for its licence in writing (#355) |
| **Cyprus (`CY`)** | Department of Lands & Surveys (DLS) | An open file exists (data.gov.cy, CC BY 4.0) but has no house numbers and covers about 4% of the country. | `place` (GeoNames S30) | Watch data.gov.cy for a complete file with house numbers |
| **Malta (`MT`)** | Planning Authority Malta | View-only / portal lookup; no open bulk address download with commercial redistribution licence. | `place` (GeoNames S30) | Monitor EU HVD release |

## Cities that publish their own register

Since #385 the build reads Sofia's register (125,245 addresses) and, beside Greece's cadastre, those of
Thessaloniki, Piraeus, Ilion, Chania, Keratsini-Drapetsona, Chalandri, Egaleo and Corfu
(`app/Data/sources/eu-cities.ts`, rows S88 and S89).

Read on 2026-12-27 and not used:

- **Gothenburg** (101,873 addresses), **Gävle** (34,415) and **Borås** (32,148), Sweden, are CC0. Malmö
  withdrew the same kind of file on 2026-09-01, because it conflicts with the licence of the national
  mapping agency and may hold personal data. The three need an answer from the cities, or a lawyer's.
  Gothenburg's server also has a certificate that cannot be verified.
- **Helsingborg** (CC BY 4.0) and **Oeiras**, Portugal (CC BY 4.0) refuse the download.
- **Örebro** marks its file as not open; **Stockholm** and **Athens** state no licence.
- **Romania, Hungary, Cyprus, Malta**: no city with positions was found.

**Swedish hamlets and farms (#487)** are streets of their own from GeoNames (S30), about 14,300 of 43,500, so that
`Duvedsbyn 308, Duved` finds Duvedsbyn. GeoNames has no postal town, so a hamlet is taken only when the seven streets
nearest to it share one, which was right for 93% of the 832 such hamlets that a business address names. Its points are
often rounded to a minute, up to about a kilometre off (`app/Data/Hamlets.ts`).

## The European Commission's copies

Eurostat's GISCO service publishes [address files by country](https://gisco-services.ec.europa.eu/pub/Inspire/ANNEX-1/Addresses/), some renewed in March 2026: Sweden, Hungary, Bulgaria, Romania, Cyprus and Malta among them (read 2026-12-26). They are not a source for us as they stand. The files carry no licence, the service's [list of owners](https://gisco-services.ec.europa.eu/addressapi/copyright) names the national agency for each country, and [Eurostat's reuse policy](https://ec.europa.eu/eurostat/help/copyright-notice) excludes data identified as belonging to others from commercial use. What they change is the question to ask an agency: whether the file the Commission already publishes may be used commercially, with credit (#355).

## Isolated OSM gap layer (`osm-gap.sql`)

`app/Data/sources/osm-gap.sql` and `app/Data/sources/osm-gap.ts` implement the staging mapping for `osm-gb`, `osm-ie`, `osm-se`, `osm-hu`, and `osm-ro` under licence row S31 ([docs/legal/data-licences.md](../legal/data-licences.md)):

- Every slug starts with `status: 'counsel'` in `database/data/coverage-matrix.json`, so `stageCountry()` drops 100% of rows until counsel approves S31.
- Once approved, conflation (#33) never merges or deduplicates OSM rows with any non-OSM dataset, preserving the ODbL Derivative Database boundary.
- Meanwhile, `database/data/coverage-matrix.json` and the public `/coverage` page accurately list all seven countries at `place` level (GeoNames S30).
