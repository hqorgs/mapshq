# ADR 0003: Data sources and per-country coverage matrix

- Status: accepted (decision by Chris, 2026-12-01). The OSM gap layer (S31) is used subject to a
  lawyer's review before launch.
- Issue: #11. Depends on the licence review in #10 (`docs/legal/data-licences.md`).
- Machine-readable copy: `database/data/coverage-matrix.json`, validated by
  `database/data/coverage-matrix.schema.ts` (`bun test tests/data/coverage-matrix.test.ts`).
  Consumed by the source seeder (#20) and the public coverage page (#128).
- Pinned Overture release: `2026-11-18.0`. Country list and source names read from the Overture
  attribution page on 2026-12-01.

## Context

MapsHQ launches in North America and Europe. Coverage is uneven: Overture addresses covers 29 of
the launch countries (some source by source, some only partly), five EU members and the United
Kingdom have no Overture source at all, and some Overture sources are blocked by the licence
review. Customers will ask what MapsHQ can and cannot resolve in each country, and the seeder, the
attribution output and the coverage page all need one list of sources to agree on.

## Decision

1. **One row per country.** Every launch country has a row naming the source for each tier
   (address, street, place, postcode) or saying explicitly that the tier is not available and why.
   The tables below are the matrix; the JSON copy is authoritative for code and must be kept in
   step with this document.
2. **Every source cites its licence row.** Each source carries the row id (S01 to S52) in the
   licence review that decided it, and its `status` is copied from that row: approved →
   `approved`, approved with conditions → `conditional`, blocked → `blocked`, needs counsel →
   `pending`. The test reads the licence review and fails if a status drifts.
3. **Overture is the primary address feed**, admitted source by source. Blocked Overture sources
   (Michigan counties S06, US local sources S54 to S59, Yukon S10)
   stay in the matrix as `blockedSources` so staging can filter their rows out; they are never a
   tier source.
4. **Germany is recorded per Land.** Overture has sources for 15 Länder and none for Bavaria, which
   sells its house coordinates. Its streets come from its open landscape model (S53, 2026-12-25),
   without house numbers (see [Germany by Land](#germany-by-land)).
5. **Gap countries use the OpenStreetMap gap layer (S31)** for the United Kingdom, Ireland,
   Sweden, Hungary, Romania and Bavaria: a separate layer that is never merged, matched or
   deduplicated against other sources (licence review, OpenStreetMap section). Its rows are
   `pending` until counsel signs off. Because that review may go against us, the **expected level
   for these areas is the level reachable without OSM**: street for the United Kingdom (OS Open
   Names) and Bavaria (Basis-DLM), place (GeoNames) elsewhere. OSM raises the level where it has address tags; #27 and #25
   measure how much. Greece was on this list until #27 found the Hellenic Cadastre's open addresses
   (S49, 2026-12-22), which replace the layer there.
6. **Bulgaria, Cyprus and Malta** are absent from Overture's address list for the pinned release
   (confirmed against the attribution page), and the OSM decision does not cover them. They are
   place-level (GeoNames) until #27 finds an approved source.
7. **Places come from GeoNames (S30) in every country**, one source row per country. Overture
   divisions (S28) and the other ODbL Overture themes (S29) are blocked for the search index and
   are not in the matrix.
8. **Streets come from the address sources** (street keys are built from address points, as in
   benchmark B0), plus TIGER/Line street names and ranges in the United States (S34) and OS Open
   Names in Great Britain (S36). **Postcodes come from the address sources** where rows carry
   them, plus OS Code-Point Open (S37) and the ONS postcode products (S38) for Great Britain.
   Northern Ireland postcodes (S39) are blocked. *(2026-12-08, #26: Great Britain's unit
   postcodes are staged from OS Open Names (S36), which carries Code-Point Open's units with the
   place each lies in; Code-Point Open and the ONS products are not read separately.)*
   *(2026-12-27, #385: Sofia (S88) and eight Greek municipalities (S89) publish their own address
   registers, and these are read like the US and Canadian cities'.)*
   *(2026-12-27, #383: Mexico's directory of economic units (S87) gives house numbers for its streets,
   also where the register has only some of them.)*
   *(2026-12-27, #381: Ireland's streets and house numbers also come from its valuation list of
   commercial property (S86).)*
   *(2026-12-27, #380: the United Kingdom's food hygiene register (S85) gives house numbers the same
   way, for the same streets.)*
   *(2026-12-27, #379: Northern Ireland's streets come from Ordnance Survey of Northern Ireland's
   gazetteer (S84), which names no town; each takes the settlement around it.)*
   *(2026-12-24, #257: Brussels, the Helsinki region and South Tyrol publish every street's name
   in both official languages (S50 to S52). Overture's rows carry one, so clustering adds the other as an
   alternative name. No address comes from these sources.)*
   *(2026-12-25, #322: where a street has no register's house, the street address and point of a
   business (Overture places, S48, without Foursquare's records) give its number, answered as
   approximate. It never makes a street, a town or a postcode.)*
   *(2026-12-25, #323: Sweden, Hungary, Romania, Bulgaria, Ireland, Cyprus and Malta have no open
   register, so there, and only there, the same addresses give the streets too. Those countries
   stay at place level.)*
   *(2026-12-25, #328: how many Wikipedia articles there are about a street, from Wikidata (S69,
   CC0), counts towards its importance, so that Berlin's Unter den Linden comes before Duisburg's.
   Nothing of it is shown, so it is no `DataSource`; `database/data/known-streets.json` holds it,
   made by `scripts/known-streets.ts`.)*
9. **Expected level** is `rooftop` (house-number points exist for most of the country), `street`
   (streets but not house numbers) or `place` (localities only). Overture point placement varies
   by source (building, entrance, parcel centroid), so `rooftop` is a level of detail, not a
   placement guarantee; #23 tracks placement for the NAD.
10. **Owners.** Each country names the ingest issues that own its data: #22 (Overture), #23 (US gap
    fill), #24 (OpenAddresses for European gaps), #25 (Germany), #26 (UK), #27 (IE, SE, HU, RO,
    GR, BG, CY, MT), #28 (TIGER), #29 (places) and #30 (postcodes). In the JSON they are plan ids
    `M22` to `M30`.

### Credit lines

Credit lines are the `attributionText` of each source. Where a licence requires a date in the
credit, the text carries a placeholder that the build fills from the source release (#44):
`{year}` (year of the release), `{updated}` (publisher's last update) and `{downloaded}` (date we
fetched it). Normalised addresses are modified data, so the credits for DL-DE-BY-2.0, Croatia,
Serbia, INEGI, Statistics Canada and IGN Spain say "adapted", "modified" or "Obra derivada".
Courtesy credits are kept for CC0 and public-domain sources even though none is required.

## Coverage matrix

Sources are named by slug and licence row; pending sources are marked. The Faroe Islands and
Greenland are not named in #11 but are in Overture and were counted in B0, so they have rows.

### North America

| Country | Address source | Street source | Place source | Postcode source | Licence | Credit line | Expected level | Known gaps | Owner |
|---|---|---|---|---|---|---|---|---|---|
| Canada (CA) | `overture-ca-statcan` S08, `overture-ca-qc` S09, `ca-on-peel` S70, `ca-on-norfolk` S71, `ca-on-barrie` S72, `ca-on-kingston` S73, `ca-bc-kamloops` S74, `ca-bc-nanaimo` S75, `ca-bc-prince-george` S76, `ca-bc-abbotsford` S77, `ca-on-durham` S78, `ca-ns-civic` S79, `ca-nb-civic` S80 | `overture-ca-statcan` S08, `overture-ca-qc` S09, `ca-on-peel` S70, `ca-on-norfolk` S71, `ca-on-barrie` S72, `ca-on-kingston` S73, `ca-bc-kamloops` S74, `ca-bc-nanaimo` S75, `ca-bc-prince-george` S76, `ca-bc-abbotsford` S77, `ca-on-durham` S78, `ca-ns-civic` S79, `ca-nb-civic` S80 | `geonames-ca` S30 | `overture-ca-statcan` S08, `overture-ca-qc` S09 | CC-BY-4.0, LicenseRef-StatCan-Open-Licence (S08, S09, S30) | Adapted from Statistics Canada, National Address Register, 2024. This does not constitute an endorsement by Statistics Canada of this product. | `rooftop` | The Yukon civic address source is blocked (licence not read); Yukon relies on the national register's rows. No open source of Canadian postal codes is in the licence review: postcodes come only from address rows that carry one, expected to be sparse. Check at staging (#30). | #22, #29, #30 |
| Mexico (MX) | `overture-mx-inegi` S11, `inegi-mx-denue` S87 | `overture-mx-inegi` S11 | `geonames-mx` S30 | `overture-mx-inegi` S11 | CC-BY-4.0, LicenseRef-INEGI-Libre-Uso (S11, S30, S87) | Fuente: INEGI, Censos Económicos, {updated}. Transformed by MapsHQ; not an INEGI product. | `rooftop` | 15.7M of 30.7M Overture rows have no house number (B0), so about half of Mexican results resolve at street level. | #22, #29, #30 |
| United States (US) | `overture-us-nad` S01, `overture-us-public-domain` S02, `overture-us-cc-by` S03, `overture-us-ca-fl-public-record` S04, `overture-us-mn` S05, `nad-us` S33 | `overture-us-nad` S01, `overture-us-public-domain` S02, `overture-us-cc-by` S03, `overture-us-ca-fl-public-record` S04, `overture-us-mn` S05, `nad-us` S33, `tiger-us` S34 | `geonames-us` S30 | `overture-us-nad` S01, `nad-us` S33, `tiger-us` S34 | CC-BY-4.0, LicenseRef-MnGeo-Disclaimer, LicenseRef-PublicDomain, LicenseRef-US-State-PD-Judicial, LicenseRef-USGov-PD (S01, S02, S03, S04, S05, S30, S33, S34) | Per source (see Sources) | `rooftop` | Overture describes US coverage as partial: the NAD plus county sources in a limited set of states. Per-state shortfall is measured in #23. Allegan, Kent and Muskegon counties (MI) and the local sources with unread terms (CO, OR, Oakland County MI, MS, NYC, Carson City NV) are blocked and filtered out; those areas rely on the NAD where it has rows. Where no address point exists, TIGER address ranges give interpolated numbers (#28); TIGER is not used for house points. NAD point placement varies (rooftop, parcel centroid, entrance); parcel centroids must not be reported as rooftop (#23). | #22, #23, #28, #29, #30 |

### Europe covered by Overture addresses

| Country | Address source | Street source | Place source | Postcode source | Licence | Credit line | Expected level | Known gaps | Owner |
|---|---|---|---|---|---|---|---|---|---|
| Austria (AT) | `overture-at` S12 | `overture-at` S12 | `geonames-at` S30 | `overture-at` S12 | CC-BY-4.0 (S12, S30) | © Austrian Address Register, licensed under CC BY 4.0 | `rooftop` | None known | #22, #29, #30 |
| Belgium (BE) | `overture-be-wallonia` S12, `overture-be-flanders` S12, `overture-be-brussels` S12 | `overture-be-wallonia` S12, `overture-be-flanders` S12, `overture-be-brussels` S12, `urbis-street-names-be` S50 | `geonames-be` S30 | `overture-be-wallonia` S12, `overture-be-flanders` S12, `overture-be-brussels` S12 | CC-BY-4.0, CC0-1.0 (S12, S30, S50) | Wallonia data from ICAR, licensed under CC BY 4.0 | `rooftop` | None known | #22, #29, #30 |
| Croatia (HR) | `overture-hr` S23 | `overture-hr` S23 | `geonames-hr` S30 | `overture-hr` S23 | CC-BY-4.0, LicenseRef-HR-Open-Licence (S23, S30) | Državna geodetska uprava, last updated {updated}, Open Licence (data.gov.hr/otvorena-dozvola), modified by MapsHQ | `rooftop` | None known | #22, #29, #30 |
| Czechia (CZ) | `overture-cz` S12 | `overture-cz` S12 | `geonames-cz` S30 | `overture-cz` S12 | CC-BY-4.0 (S12, S30) | ČÚZK, {year}. Contains data from Český úřad zeměměřický a katastrální, licensed under CC BY 4.0, adapted by MapsHQ | `rooftop` | 1.44M of 3.02M rows have no street (house numbers in villages without street names, B0); those resolve by locality and number. | #22, #29, #30 |
| Denmark (DK) | `overture-dk` S18 | `overture-dk` S18 | `geonames-dk` S30 | `overture-dk` S18 | CC-BY-4.0, LicenseRef-DK-Frie-Geodata (S18, S30) | Indeholder data fra Styrelsen for Dataforsyning og Infrastruktur, adressedata, {downloaded} | `rooftop` | None known | #22, #29, #30 |
| Estonia (EE) | `overture-ee` S17 | `overture-ee` S17 | `geonames-ee` S30 | `ads-ee-postcodes` S81 | CC-BY-4.0, CC0-1.0 (S17, S30, S81) | Estonian Land Board (Maa-amet) | `rooftop` | 0.96M of 2.28M rows have no street (farm and village addresses by name, B0). | #22, #29, #30 |
| Faroe Islands (FO) | `overture-fo` S26 | `overture-fo` S26 | `geonames-fo` S30 | `overture-fo` S26 | CC-BY-4.0, LicenseRef-FO-Umhvorvisstovan (S26, S30) | Data from the Faroese Environment Agency, Umhvørvisstovan, address data, {downloaded} | `rooftop` | Not named in #11; included because Overture covers it and B0 counted it. | #22, #29, #30 |
| Finland (FI) | `overture-fi` S12 | `overture-fi` S12, `dvv-building-addresses-fi` S83 | `geonames-fi` S30 | `overture-fi` S12 | CC-BY-4.0 (S12, S30, S83) | Syke, licensed under CC BY 4.0 | `rooftop` | None known | #22, #29, #30 |
| France (FR) | `overture-fr` S16 | `overture-fr` S16 | `geonames-fr` S30 | `overture-fr` S16 | CC-BY-4.0, etalab-2.0 (S16, S30) | Base Adresse Nationale (adresse.data.gouv.fr), last updated {updated}, Licence Ouverte 2.0 | `rooftop` | None known | #22, #29, #30 |
| Germany (DE) | `overture-de-bw` S14, `overture-de-bb` S14, `overture-de-hh` S14, `overture-de-rp` S14, `overture-de-sl` S14, `overture-de-sn` S14, `overture-de-st` S14, `overture-de-th` S14, `overture-de-be` S15, `overture-de-he` S15, `overture-de-nw` S15, `overture-de-hb` S12, `overture-de-mv` S12, `overture-de-ni` S12, `overture-de-sh` S12, `osm-de-by` S31 (pending counsel) | `overture-de-bw` S14, `overture-de-bb` S14, `overture-de-hh` S14, `overture-de-rp` S14, `overture-de-sl` S14, `overture-de-sn` S14, `overture-de-st` S14, `overture-de-th` S14, `overture-de-be` S15, `overture-de-he` S15, `overture-de-nw` S15, `overture-de-hb` S12, `overture-de-mv` S12, `overture-de-ni` S12, `overture-de-sh` S12, `basis-dlm-de-by` S53, `osm-de-by` S31 (pending counsel) | `geonames-de` S30 | `overture-de-bw` S14, `overture-de-bb` S14, `overture-de-hh` S14, `overture-de-rp` S14, `overture-de-sl` S14, `overture-de-sn` S14, `overture-de-st` S14, `overture-de-th` S14, `overture-de-be` S15, `overture-de-he` S15, `overture-de-nw` S15, `overture-de-hb` S12, `overture-de-mv` S12, `overture-de-ni` S12, `overture-de-sh` S12 | CC-BY-4.0, DL-DE-BY-2.0, DL-DE-ZERO-2.0, ODbL-1.0 (S12, S14, S15, S30, S31, S53) | Per Land (see Sources) | `rooftop` | Bavaria is at street level: its house coordinates are sold, not open, so streets come from the state's own landscape model (Basis-DLM) without house numbers. The separate OSM gap layer would add house numbers after counsel review. Overture describes German coverage as partial without saying where; #25 measures each Land against household counts. | #22, #25, #29, #30 |
| Greenland (GL) | `overture-gl` S27 | `overture-gl` S27 | `geonames-gl` S30 | `overture-gl` S27 | CC-BY-4.0, LicenseRef-GL-Asiaq (S27, S30) | Contains data from Asiaq, Greenland Survey, address data, {downloaded} | `rooftop` | Not named in #11; included because Overture covers it and B0 counted it. | #22, #29, #30 |
| Iceland (IS) | `overture-is` S24 | `overture-is` S24 | `geonames-is` S30 | `overture-is` S24, `overture-is-postal-cities` S24 | CC-BY-4.0, LicenseRef-IS-Reuse-Guidelines (S24, S30) | Byggir á upplýsingum frá Húsnæðis-, mannvirkja- og skipulagsstofnun (HMS) | `rooftop` | None known | #22, #29, #30 |
| Italy (IT) | `overture-it` S12 | `overture-it` S12, `south-tyrol-street-names-it` S52 | `geonames-it` S30 | `overture-it` S12 | CC-BY-4.0, CC0-1.0 (S12, S30, S52) | Archivio Nazionale dei Numeri Civici delle Strade Urbane (ANNCSU), licensed under CC BY 4.0 | `rooftop` | None known | #22, #29, #30 |
| Latvia (LV) | `overture-lv` S12 | `overture-lv` S12 | `geonames-lv` S30 | `overture-lv` S12 | CC-BY-4.0 (S12, S30) | Valsts zemes dienests, licensed under CC BY 4.0 | `rooftop` | 0.23M of 0.55M rows have no street (B0). | #22, #29, #30 |
| Liechtenstein (LI) | `overture-li` S25 | `overture-li` S25 | `geonames-li` S30 | `overture-li` S25 | CC-BY-4.0, LicenseRef-LI-OGD-2.0 (S25, S30) | Liechtensteinische Landesverwaltung | `rooftop` | None known | #22, #24, #29 |
| Lithuania (LT) | `overture-lt` S12 | `overture-lt` S12 | `geonames-lt` S30 | `overture-lt` S12 | CC-BY-4.0 (S12, S30) | State Enterprise Centre of Registers, licensed under CC BY 4.0 | `rooftop` | None known | #22, #29, #30 |
| Luxembourg (LU) | `overture-lu` S17 | `overture-lu` S17 | `geonames-lu` S30 | `overture-lu` S17 | CC-BY-4.0, CC0-1.0 (S17, S30) | The Luxembourg open data platform (data.public.lu) | `rooftop` | None known | #22, #29, #30 |
| Netherlands (NL) | `overture-nl` S17 | `overture-nl` S17 | `geonames-nl` S30 | `overture-nl` S17 | CC-BY-4.0, CC0-1.0 (S17, S30) | BAG (Basisregistratie Adressen en Gebouwen) from PDOK, sourced from Kadaster | `rooftop` | None known | #22, #29, #30 |
| Norway (NO) | `overture-no` S12 | `overture-no` S12 | `geonames-no` S30 | `overture-no` S12 | CC-BY-4.0 (S12, S30) | Kartverket, licensed under CC BY 4.0 | `rooftop` | None known | #22, #29, #30 |
| Poland (PL) | `overture-pl` S20 | `overture-pl` S20 | `geonames-pl` S30 | `overture-pl` S20 | CC-BY-4.0, LicenseRef-PL-NoConditions (S20, S30) | Poland data from the Polish Law on Geodesy and Cartography | `rooftop` | 3.08M of 8.64M rows have no street (village addressing, B0); those resolve by locality and number. | #22, #29, #30 |
| Portugal (PT) | `overture-pt` S21 | `overture-pt` S21 | `geonames-pt` S30 | `overture-pt` S21 | CC-BY-4.0 (S21, S30) | Instituto Nacional de Estatística, Base Nacional de Moradas, licensed under CC BY 4.0, modified by MapsHQ | `rooftop` | None known | #22, #24, #29, #30, #321 |
| Serbia (RS) | `overture-rs` S22 | `overture-rs` S22 | `geonames-rs` S30 | `overture-rs` S22 | CC-BY-4.0, LicenseRef-RS-Open-Data (S22, S30) | Republički geodetski zavod, data.gov.rs, downloaded {downloaded}, modified by MapsHQ | `rooftop` | None known | #22, #29, #30 |
| Slovakia (SK) | `overture-sk` S17 | `overture-sk` S17 | `geonames-sk` S30 | `overture-sk` S17 | CC-BY-4.0, CC0-1.0 (S17, S30) | Ministry of Interior of the Slovak Republic | `rooftop` | 0.94M of 1.70M rows have no street (B0). | #22, #29, #30 |
| Slovenia (SI) | `overture-si` S12 | `overture-si` S12 | `geonames-si` S30 | `overture-si` S12 | CC-BY-4.0 (S12, S30) | GURS, licensed under CC BY 4.0 | `rooftop` | None known | #22, #29, #30 |
| Spain (ES) | `overture-es` S13 | `overture-es` S13 | `geonames-es` S30 | `overture-es` S13 | CC-BY-4.0 (S13, S30) | Obra derivada de datos de direcciones {updated} CC-BY 4.0 scne.es | `rooftop` | None known | #22, #29, #30 |
| Switzerland (CH) | `overture-ch` S19 | `overture-ch` S19 | `geonames-ch` S30 | `overture-ch` S19 | CC-BY-4.0, LicenseRef-swisstopo-OGD (S19, S30) | ©swisstopo | `rooftop` | None known | #22, #29, #30 |

### Europe not covered by Overture addresses

| Country | Address source | Street source | Place source | Postcode source | Licence | Credit line | Expected level | Known gaps | Owner |
|---|---|---|---|---|---|---|---|---|---|
| Bulgaria (BG) | `bg-sofia` S88 | `bg-sofia` S88 | `geonames-bg` S30 | Not available: No approved postcode source. | CC-BY-4.0 (S30, S88) | Столична община (Sofia Municipality), urbandata.sofia.bg, CC BY, modified by MapsHQ | `place` | EU member absent from Overture addresses. Sofia and its villages have the city's own register (#385); elsewhere places (GeoNames) and the houses of businesses (#323) until #27 finds an approved source; the OSM gap layer decision does not cover it. | #27, #29 |
| Cyprus (CY) | Not available: Not in Overture (confirmed against the attribution page for 2026-11-18.0); no approved gap source. | Not available: No approved street source. | `geonames-cy` S30 | Not available: No approved postcode source. | CC-BY-4.0 (S30) | GeoNames only | `place` | EU member absent from Overture addresses. Places only (GeoNames) until #27 finds an approved source; the OSM gap layer decision does not cover it. | #27, #29 |
| Greece (GR) | `openaddresses-gr` S49, `gr-thessaloniki` S89, `gr-piraeus` S89, `gr-ilion` S89, `gr-chania` S89, `gr-keratsini` S89, `gr-chalandri` S89, `gr-egaleo` S89, `gr-corfu` S89 | `openaddresses-gr` S49, `gr-thessaloniki` S89, `gr-piraeus` S89, `gr-ilion` S89, `gr-chania` S89, `gr-keratsini` S89, `gr-chalandri` S89, `gr-egaleo` S89, `gr-corfu` S89 | `geonames-gr` S30 | Not available: The Hellenic Cadastre publishes no postcodes with its addresses. | CC-BY-4.0 (S30, S49, S89) | Hellenic Cadastre (Ελληνικό Κτηματολόγιο), data.gov.gr, CC BY 4.0, modified by MapsHQ | `street` | House numbers are those property owners declared, about 1.2 million of about 6 million; no postcodes; several islands and rural municipalities have few or none. | #24, #27, #29 |
| Hungary (HU) | `osm-hu` S31 (pending counsel) | `osm-hu` S31 (pending counsel) | `geonames-hu` S30 | `osm-hu` S31 (pending counsel) | CC-BY-4.0, ODbL-1.0 (S30, S31) | © OpenStreetMap contributors (openstreetmap.org/copyright) | `place` | Not in Overture. The guaranteed level is place (GeoNames). The separate OSM gap layer adds streets and house numbers where OSM has address tags, pending counsel review; its density is measured in #27. An open national register published as an EU high-value dataset would replace OSM; #27 checks first. | #27, #29, #30 |
| Ireland (IE) | `tailte-ie-valuation` S86, `osm-ie` S31 (pending counsel) | `tailte-ie-valuation` S86, `osm-ie` S31 (pending counsel) | `geonames-ie` S30, `tailte-ie-placenames` S82 | Not available: Eircode is not open and no approved postcode source exists. | CC-BY-4.0, ODbL-1.0 (S30, S31, S82, S86) | © OpenStreetMap contributors (openstreetmap.org/copyright) | `place` | Not in Overture. The guaranteed level is place (GeoNames). The separate OSM gap layer adds streets and house numbers where OSM has address tags, pending counsel review; its density is measured in #27. An open national register published as an EU high-value dataset would replace OSM; #27 checks first. Eircode (the national postcode database) is not open; postcodes are not available. | #27, #29, #30 |
| Malta (MT) | Not available: Not in Overture (confirmed against the attribution page for 2026-11-18.0); no approved gap source. | Not available: No approved street source. | `geonames-mt` S30 | Not available: No approved postcode source. | CC-BY-4.0 (S30) | GeoNames only | `place` | EU member absent from Overture addresses. Places only (GeoNames) until #27 finds an approved source; the OSM gap layer decision does not cover it. | #27, #29 |
| Romania (RO) | `osm-ro` S31 (pending counsel) | `osm-ro` S31 (pending counsel) | `geonames-ro` S30 | `osm-ro` S31 (pending counsel) | CC-BY-4.0, ODbL-1.0 (S30, S31) | © OpenStreetMap contributors (openstreetmap.org/copyright) | `place` | Not in Overture. The guaranteed level is place (GeoNames). The separate OSM gap layer adds streets and house numbers where OSM has address tags, pending counsel review; its density is measured in #27. An open national register published as an EU high-value dataset would replace OSM; #27 checks first. | #27, #29, #30 |
| Sweden (SE) | `osm-se` S31 (pending counsel) | `osm-se` S31 (pending counsel) | `geonames-se` S30 | `osm-se` S31 (pending counsel) | CC-BY-4.0, ODbL-1.0 (S30, S31) | © OpenStreetMap contributors (openstreetmap.org/copyright) | `place` | Not in Overture. The guaranteed level is place (GeoNames). The separate OSM gap layer adds streets and house numbers where OSM has address tags, pending counsel review; its density is measured in #27. An open national register published as an EU high-value dataset would replace OSM; #27 checks first. | #27, #29, #30 |
| United Kingdom (GB) | `osm-gb` S31 (pending counsel), `fsa-gb-food-hygiene` S85 | `os-open-names-gb` S36, `osni-gb-streetnames` S84 | `geonames-gb` S30 | `os-code-point-open-gb` S37, `ons-postcodes-gb` S38 | CC-BY-4.0, ODbL-1.0, OGL-UK-3.0 (S30, S31, S36, S37, S38, S84, S85) | Contains OS data © Crown copyright and database right {year}. Contains Royal Mail data © Royal Mail copyright and database right {year}. | `street` | There is no open national address register (the Royal Mail PAF and OS AddressBase are not open), so the UK is street and postcode level. House numbers come only from the separate OSM gap layer, where OSM has them, after counsel review; they are never merged with OS data. Northern Ireland has streets (OSNI's gazetteer, each in its settlement) and no postcodes: OS Open Names and Code-Point Open cover Great Britain only, and NI postcodes (BT) are blocked. | #26, #29, #30 |

### Germany by Land

| Land | Source | Licence | Credit line | Expected level |
|---|---|---|---|---|
| Baden-Württemberg (DE-BW) | `overture-de-bw` S14 | DL-DE-BY-2.0 | Landesamt für Geoinformation und Landentwicklung Baden-Württemberg (LGL), dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ | `rooftop` |
| Bavaria (DE-BY) | `basis-dlm-de-by` S53 (streets), `osm-de-by` S31 (pending counsel) | CC-BY-4.0, ODbL-1.0 | Geobasisdaten: Bayerische Vermessungsverwaltung – www.geodaten.bayern.de, CC BY 4.0, data modified by MapsHQ | `street` (Not in Overture, and the state sells its house coordinates. Streets come from its open landscape model (Basis-DLM), without house numbers; places from GeoNames. The OSM gap layer would add house numbers after counsel review.) |
| Berlin (DE-BE) | `overture-de-be` S15 | DL-DE-ZERO-2.0 | Geoportal Berlin | `rooftop` |
| Brandenburg (DE-BB) | `overture-de-bb` S14 | DL-DE-BY-2.0 | GeoBasis-DE/LGB, dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ | `rooftop` |
| Bremen (DE-HB) | `overture-de-hb` S12 | CC-BY-4.0 | Landesamt GeoInformation Bremen, licensed under CC BY 4.0 | `rooftop` |
| Hamburg (DE-HH) | `overture-de-hh` S14 | DL-DE-BY-2.0 | Freie und Hansestadt Hamburg, Landesbetrieb Geoinformation und Vermessung, dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ | `rooftop` |
| Hesse (DE-HE) | `overture-de-he` S15 | DL-DE-ZERO-2.0 | Hessische Verwaltung für Bodenmanagement und Geoinformation | `rooftop` |
| Mecklenburg-Vorpommern (DE-MV) | `overture-de-mv` S12 | CC-BY-4.0 | Landesamt für innere Verwaltung Mecklenburg-Vorpommern, licensed under CC BY 4.0 | `rooftop` |
| Lower Saxony (DE-NI) | `overture-de-ni` S12 | CC-BY-4.0 | Landesamt für Geoinformation und Landesvermessung Niedersachsen, licensed under CC BY 4.0 | `rooftop` |
| North Rhine-Westphalia (DE-NW) | `overture-de-nw` S15 | DL-DE-ZERO-2.0 | Geobasis NRW | `rooftop` |
| Rhineland-Palatinate (DE-RP) | `overture-de-rp` S14 | DL-DE-BY-2.0 | GeoBasis-DE/LVermGeo RP, dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ | `rooftop` |
| Saarland (DE-SL) | `overture-de-sl` S14 | DL-DE-BY-2.0 | GeoBasis-DE/LVermGeo SL, dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ | `rooftop` |
| Saxony (DE-SN) | `overture-de-sn` S14 | DL-DE-BY-2.0 | Staatsbetrieb Geobasisinformation und Vermessung Sachsen, dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ | `rooftop` |
| Saxony-Anhalt (DE-ST) | `overture-de-st` S14 | DL-DE-BY-2.0 | GeoBasis-DE/LVermGeo ST, dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ | `rooftop` |
| Schleswig-Holstein (DE-SH) | `overture-de-sh` S12 | CC-BY-4.0 | ©GeoBasis-DE/LVermGeo SH, licensed under CC BY 4.0 | `rooftop` |
| Thuringia (DE-TH) | `overture-de-th` S14 | DL-DE-BY-2.0 | Freistaat Thüringen, dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ | `rooftop` |

## Sources

| Slug | Row | Provider | Tier | Licence | Status | Credit line |
|---|---|---|---|---|---|---|
| `overture-us-nad` | S01 | overture | address | LicenseRef-USGov-PD | conditional | National Address Database (NAD) from the U.S. Department of Transportation |
| `overture-us-public-domain` | S02 | overture | address | LicenseRef-PublicDomain | approved | Address data from Los Angeles County, Fresno County, Santa Cruz County, Napa County and San Francisco (California), Massachusetts, New Orleans and Lackawanna County |
| `overture-us-cc-by` | S03 | overture | address | CC-BY-4.0 | conditional | Address data from Nevada County CA, Sacramento County CA, Hillsborough County FL, Manatee County FL, DeKalb County GA, Clarke County GA, City of Boise ID and Waupaca County WI, licensed under CC BY 4.0 |
| `overture-us-ca-fl-public-record` | S04 | overture | address | LicenseRef-US-State-PD-Judicial | conditional | County address data from California counties and the Florida Department of Revenue |
| `overture-us-mn` | S05 | overture | address | LicenseRef-MnGeo-Disclaimer | conditional | MnGeo |
| `overture-us-mi-counties` | S06 | overture | address | LicenseRef-MI-County-Licence | blocked | Reproduced with permission granted by Allegan, Kent and Muskegon counties |
| `overture-us-co` | S54 | overture | address | LicenseRef-Colorado-OIT | blocked | State of Colorado Public addresses |
| `overture-us-or` | S55 | overture | address | LicenseRef-Oregon-GEOHub | blocked | State of Oregon, GEOHub |
| `overture-us-mi-oakland` | S56 | overture | address | LicenseRef-Oakland-County-Open-Data | blocked | Oakland County, Michigan |
| `overture-us-ms` | S57 | overture | address | No licence found for the address points | blocked | Address data from Mississippi MARIS and DeSoto County |
| `overture-us-ny-nyc` | S58 | overture | address | NYC Open Data Terms of Use (not read) | blocked | City of New York |
| `overture-us-nv-carson-city` | S59 | overture | address | Conditions on the dataset, no licence granted | blocked | Carson City |
| `nad-us` | S33 | nad | address | LicenseRef-USGov-PD | conditional | National Address Database (NAD) from the U.S. Department of Transportation |
| `us-wi-milwaukee` | S60 | national | address | LicenseRef-CC-BY | conditional | City of Milwaukee, Master Address Index and Parcel Outlines, CC BY, modified by MapsHQ |
| `us-pa-allegheny` | S61 | national | address | CC0-1.0 | approved | Allegheny County and the Western Pennsylvania Regional Data Center |
| `us-mn-olmsted` | S62 | national | address | LicenseRef-MnGeo-Disclaimer | conditional | MnGeo and Olmsted County |
| `us-ga-alpharetta` | S63 | national | address | CC-BY-4.0 | conditional | City of Alpharetta, GA, Address Points, CC BY 4.0, modified by MapsHQ |
| `us-ga-johns-creek` | S64 | national | address | CC-BY-4.0 | conditional | City of Johns Creek, GA, Address Points, CC BY 4.0, modified by MapsHQ |
| `us-ga-sandy-springs` | S65 | national | address | CC-BY-4.0 | conditional | City of Sandy Springs, Georgia, Address Points, CC BY 4.0, modified by MapsHQ |
| `us-ga-dekalb` | S66 | national | address | CC-BY-4.0 | conditional | DeKalb County, GA, Address, CC BY 4.0, modified by MapsHQ |
| `us-ga-athens-clarke` | S67 | national | address | CC-BY-4.0 | conditional | Athens-Clarke County, GA, Address Point, CC BY 4.0, modified by MapsHQ |
| `us-mi-ottawa` | S68 | national | address | LicenseRef-Ottawa-County-MI-Open-Data | conditional | Data provided by Ottawa County, Michigan (Geospatial Insights & Solutions), retrieved {downloaded}, filtered and combined with other sources by MapsHQ |
| `tiger-us` | S34 | tiger | street | LicenseRef-USGov-PD | conditional | U.S. Census Bureau, TIGER/Line® |
| `overture-ca-statcan` | S08 | overture | address | LicenseRef-StatCan-Open-Licence | conditional | Adapted from Statistics Canada, National Address Register, 2024. This does not constitute an endorsement by Statistics Canada of this product. |
| `overture-ca-qc` | S09 | overture | address | CC-BY-4.0 | conditional | Government of Le ministère des Ressources naturelles et des Forêts, licensed under CC BY 4.0 |
| `overture-ca-yt` | S10 | overture | address | Open Government Licence - Yukon (not read) | blocked | Yukon data from Government of Yukon |
| `ca-on-peel` | S70 | national | address | LicenseRef-Peel-Open-Data-1.0 | conditional | Contains public sector Information made available under The Regional Municipality of Peel's Open Data Licence - Version 1.0. |
| `ca-on-norfolk` | S71 | national | address | LicenseRef-Norfolk-County-ON-Open-Data | conditional | Contains public sector Information made available under Norfolk County's Open Data Licence |
| `ca-on-barrie` | S72 | national | address | LicenseRef-OGL-Barrie-1.0 | conditional | Contains information licensed under the Open Government Licence – Barrie. |
| `ca-on-kingston` | S73 | national | address | LicenseRef-Kingston-Open-Data-1.0 | conditional | Contains information licensed under the Open Data Licence – City of Kingston. |
| `ca-bc-kamloops` | S74 | national | address | LicenseRef-OGL-Kamloops-1.0 | conditional | Contains information licensed under the Open Government Licence - Kamloops. |
| `ca-bc-nanaimo` | S75 | national | address | LicenseRef-OGL-Nanaimo-2.0 | conditional | Contains information licenced under the Open Government Licence – Nanaimo. |
| `ca-bc-prince-george` | S76 | national | address | LicenseRef-OGL-Prince-George-2.0 | conditional | Contains information licensed under the Open Government License – City of Prince George. |
| `ca-bc-abbotsford` | S77 | national | address | LicenseRef-OGL-Abbotsford-2.0 | conditional | Contains information licenced under the Open Government Licence – City of Abbotsford. |
| `ca-on-durham` | S78 | national | address | LicenseRef-Durham-Open-Data-1.0 | conditional | Contains public sector information made available under The Regional Municipality of Durham's Open Data Licence |
| `ca-ns-civic` | S79 | national | address | LicenseRef-OGL-Nova-Scotia-1.1 | conditional | Contains information licensed under the Open Government Licence – Nova Scotia |
| `ca-nb-civic` | S80 | national | address | LicenseRef-GeoNB-ODL-1.0 | conditional | Contains information licenced under the GeoNB Open Data Licence. |
| `overture-mx-inegi` | S11 | overture | address | LicenseRef-INEGI-Libre-Uso | conditional | Fuente: INEGI, Censos Económicos, {updated}. Transformed by MapsHQ; not an INEGI product. |
| `inegi-mx-denue` | S87 | national | address | LicenseRef-INEGI-Libre-Uso | conditional | Fuente: INEGI, Directorio Estadístico Nacional de Unidades Económicas (DENUE), {updated}. Transformed by MapsHQ; not an INEGI product. |
| `overture-at` | S12 | overture | address | CC-BY-4.0 | conditional | © Austrian Address Register, licensed under CC BY 4.0 |
| `overture-be-wallonia` | S12 | overture | address | CC-BY-4.0 | conditional | Wallonia data from ICAR, licensed under CC BY 4.0 |
| `overture-be-flanders` | S12 | overture | address | CC-BY-4.0 | conditional | Flanders data from AR (Adressenregister), licensed under CC BY 4.0 |
| `overture-be-brussels` | S12 | overture | address | CC-BY-4.0 | conditional | Brussels data from UrbiS, licensed under CC BY 4.0 |
| `urbis-street-names-be` | S50 | national | street | CC0-1.0 | approved | Street names from UrbIS (Paradigm, Brussels-Capital Region) |
| `overture-cz` | S12 | overture | address | CC-BY-4.0 | conditional | ČÚZK, {year}. Contains data from Český úřad zeměměřický a katastrální, licensed under CC BY 4.0, adapted by MapsHQ |
| `overture-fi` | S12 | overture | address | CC-BY-4.0 | conditional | Syke, licensed under CC BY 4.0 |
| `dvv-building-addresses-fi` | S83 | national | street | CC-BY-4.0 | conditional | Street names from Rakennusten osoitetiedot (Digital and Population Data Services Agency, 3 February 2025), CC BY 4.0, modified by MapsHQ |
| `overture-de-hb` | S12 | overture | address | CC-BY-4.0 | conditional | Landesamt GeoInformation Bremen, licensed under CC BY 4.0 |
| `overture-de-mv` | S12 | overture | address | CC-BY-4.0 | conditional | Landesamt für innere Verwaltung Mecklenburg-Vorpommern, licensed under CC BY 4.0 |
| `overture-de-ni` | S12 | overture | address | CC-BY-4.0 | conditional | Landesamt für Geoinformation und Landesvermessung Niedersachsen, licensed under CC BY 4.0 |
| `overture-de-sh` | S12 | overture | address | CC-BY-4.0 | conditional | ©GeoBasis-DE/LVermGeo SH, licensed under CC BY 4.0 |
| `overture-it` | S12 | overture | address | CC-BY-4.0 | conditional | Archivio Nazionale dei Numeri Civici delle Strade Urbane (ANNCSU), licensed under CC BY 4.0 |
| `south-tyrol-street-names-it` | S52 | national | street | CC0-1.0 | approved | Street names from the official street register of South Tyrol (Provincia autonoma di Bolzano / Autonome Provinz Bozen) |
| `overture-lv` | S12 | overture | address | CC-BY-4.0 | conditional | Valsts zemes dienests, licensed under CC BY 4.0 |
| `overture-lt` | S12 | overture | address | CC-BY-4.0 | conditional | State Enterprise Centre of Registers, licensed under CC BY 4.0 |
| `overture-no` | S12 | overture | address | CC-BY-4.0 | conditional | Kartverket, licensed under CC BY 4.0 |
| `overture-si` | S12 | overture | address | CC-BY-4.0 | conditional | GURS, licensed under CC BY 4.0 |
| `overture-es` | S13 | overture | address | CC-BY-4.0 | conditional | Obra derivada de datos de direcciones {updated} CC-BY 4.0 scne.es |
| `overture-de-bw` | S14 | overture | address | DL-DE-BY-2.0 | conditional | Landesamt für Geoinformation und Landentwicklung Baden-Württemberg (LGL), dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ |
| `overture-de-bb` | S14 | overture | address | DL-DE-BY-2.0 | conditional | GeoBasis-DE/LGB, dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ |
| `overture-de-hh` | S14 | overture | address | DL-DE-BY-2.0 | conditional | Freie und Hansestadt Hamburg, Landesbetrieb Geoinformation und Vermessung, dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ |
| `overture-de-rp` | S14 | overture | address | DL-DE-BY-2.0 | conditional | GeoBasis-DE/LVermGeo RP, dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ |
| `overture-de-sl` | S14 | overture | address | DL-DE-BY-2.0 | conditional | GeoBasis-DE/LVermGeo SL, dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ |
| `overture-de-sn` | S14 | overture | address | DL-DE-BY-2.0 | conditional | Staatsbetrieb Geobasisinformation und Vermessung Sachsen, dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ |
| `overture-de-st` | S14 | overture | address | DL-DE-BY-2.0 | conditional | GeoBasis-DE/LVermGeo ST, dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ |
| `overture-de-th` | S14 | overture | address | DL-DE-BY-2.0 | conditional | Freistaat Thüringen, dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0), data modified by MapsHQ |
| `overture-de-be` | S15 | overture | address | DL-DE-ZERO-2.0 | approved | Geoportal Berlin |
| `overture-de-he` | S15 | overture | address | DL-DE-ZERO-2.0 | approved | Hessische Verwaltung für Bodenmanagement und Geoinformation |
| `overture-de-nw` | S15 | overture | address | DL-DE-ZERO-2.0 | approved | Geobasis NRW |
| `overture-fr` | S16 | overture | address | etalab-2.0 | conditional | Base Adresse Nationale (adresse.data.gouv.fr), last updated {updated}, Licence Ouverte 2.0 |
| `overture-nl` | S17 | overture | address | CC0-1.0 | approved | BAG (Basisregistratie Adressen en Gebouwen) from PDOK, sourced from Kadaster |
| `overture-ee` | S17 | overture | address | CC0-1.0 | approved | Estonian Land Board (Maa-amet) |
| `ads-ee-postcodes` | S81 | national | postcode | CC0-1.0 | approved | Republic of Estonia Land and Spatial Development Board (Maa- ja Ruumiamet) |
| `tailte-ie-placenames` | S82 | national | place | CC-BY-4.0 | conditional | © Tailte Éireann, licensed under CC BY 4.0 |
| `overture-lu` | S17 | overture | address | CC0-1.0 | approved | The Luxembourg open data platform (data.public.lu) |
| `overture-sk` | S17 | overture | address | CC0-1.0 | approved | Ministry of Interior of the Slovak Republic |
| `overture-dk` | S18 | overture | address | LicenseRef-DK-Frie-Geodata | conditional | Indeholder data fra Styrelsen for Dataforsyning og Infrastruktur, adressedata, {downloaded} |
| `overture-ch` | S19 | overture | address | LicenseRef-swisstopo-OGD | conditional | ©swisstopo |
| `overture-pl` | S20 | overture | address | LicenseRef-PL-NoConditions | approved | Poland data from the Polish Law on Geodesy and Cartography |
| `overture-pt` | S21 | overture | address | CC-BY-4.0 | conditional | Instituto Nacional de Estatística, Base Nacional de Moradas, licensed under CC BY 4.0, modified by MapsHQ |
| `overture-rs` | S22 | overture | address | LicenseRef-RS-Open-Data | conditional | Republički geodetski zavod, data.gov.rs, downloaded {downloaded}, modified by MapsHQ |
| `overture-hr` | S23 | overture | address | LicenseRef-HR-Open-Licence | conditional | Državna geodetska uprava, last updated {updated}, Open Licence (data.gov.hr/otvorena-dozvola), modified by MapsHQ |
| `overture-is` | S24 | overture | address | LicenseRef-IS-Reuse-Guidelines | conditional | Byggir á upplýsingum frá Húsnæðis-, mannvirkja- og skipulagsstofnun (HMS) |
| `overture-is-postal-cities` | S24 | overture | postcode | LicenseRef-IS-Reuse-Guidelines | conditional | Byggt á gögnum frá Byggðastofnun |
| `overture-li` | S25 | overture | address | LicenseRef-LI-OGD-2.0 | conditional | Liechtensteinische Landesverwaltung |
| `overture-fo` | S26 | overture | address | LicenseRef-FO-Umhvorvisstovan | conditional | Data from the Faroese Environment Agency, Umhvørvisstovan, address data, {downloaded} |
| `overture-gl` | S27 | overture | address | LicenseRef-GL-Asiaq | conditional | Contains data from Asiaq, Greenland Survey, address data, {downloaded} |
| `osm-gb` | S31 | osm | address | ODbL-1.0 | pending | © OpenStreetMap contributors (openstreetmap.org/copyright) |
| `osm-ie` | S31 | osm | address | ODbL-1.0 | pending | © OpenStreetMap contributors (openstreetmap.org/copyright) |
| `osm-se` | S31 | osm | address | ODbL-1.0 | pending | © OpenStreetMap contributors (openstreetmap.org/copyright) |
| `osm-hu` | S31 | osm | address | ODbL-1.0 | pending | © OpenStreetMap contributors (openstreetmap.org/copyright) |
| `osm-ro` | S31 | osm | address | ODbL-1.0 | pending | © OpenStreetMap contributors (openstreetmap.org/copyright) |
| `openaddresses-gr` | S49 | openaddresses | address | CC-BY-4.0 | conditional | Hellenic Cadastre (Ελληνικό Κτηματολόγιο), data.gov.gr, CC BY 4.0, modified by MapsHQ |
| `bg-sofia` | S88 | national | address | CC-BY-4.0 | conditional | Столична община (Sofia Municipality), urbandata.sofia.bg, CC BY, modified by MapsHQ |
| `gr-thessaloniki` | S89 | national | address | CC-BY-4.0 | conditional | Δήμος Θεσσαλονίκης, CC BY 4.0, modified by MapsHQ |
| `gr-piraeus` | S89 | national | address | CC-BY-4.0 | conditional | Δήμος Πειραιά, CC BY 4.0, modified by MapsHQ |
| `gr-ilion` | S89 | national | address | CC-BY-4.0 | conditional | Δήμος Ιλίου, CC BY 4.0, modified by MapsHQ |
| `gr-chania` | S89 | national | address | CC-BY-4.0 | conditional | Δήμος Χανίων, CC BY 4.0, modified by MapsHQ |
| `gr-keratsini` | S89 | national | address | CC-BY-4.0 | conditional | Δήμος Κερατσινίου-Δραπετσώνας, CC BY 4.0, modified by MapsHQ |
| `gr-chalandri` | S89 | national | address | CC-BY-4.0 | conditional | Δήμος Χαλανδρίου, CC BY 4.0, modified by MapsHQ |
| `gr-egaleo` | S89 | national | address | CC-BY-4.0 | conditional | Δήμος Αιγάλεω, CC BY 4.0, modified by MapsHQ |
| `gr-corfu` | S89 | national | address | CC-BY-4.0 | conditional | Δήμος Κεντρικής Κέρκυρας και Διαποντίων Νήσων, CC BY 4.0, modified by MapsHQ |
| `osm-de-by` | S31 | osm | address | ODbL-1.0 | pending | © OpenStreetMap contributors (openstreetmap.org/copyright) |
| `basis-dlm-de-by` | S53 | national | street | CC-BY-4.0 | conditional | Geobasisdaten: Bayerische Vermessungsverwaltung – www.geodaten.bayern.de, CC BY 4.0, data modified by MapsHQ |
| `os-open-names-gb` | S36 | national | street | OGL-UK-3.0 | conditional | Contains OS data © Crown copyright and database right {year}. Contains Royal Mail data © Royal Mail copyright and database right {year}. |
| `tailte-ie-valuation` | S86 | national | address | CC-BY-4.0 | conditional | © Tailte Éireann, licensed under CC BY 4.0 |
| `osni-gb-streetnames` | S84 | national | street | OGL-UK-3.0 | conditional | Northern Ireland: contains Land & Property Services and NISRA public sector information licensed under the Open Government Licence v3.0. |
| `fsa-gb-food-hygiene` | S85 | national | address | OGL-UK-3.0 | conditional | Food hygiene register: contains Food Standards Agency public sector information licensed under the Open Government Licence v3.0. |
| `os-code-point-open-gb` | S37 | national | postcode | OGL-UK-3.0 | conditional | Contains OS data © Crown copyright and database right {year}. Contains Royal Mail data © Royal Mail copyright and database right {year}. Contains National Statistics data © Crown copyright and database right {year}. |
| `ons-postcodes-gb` | S38 | national | postcode | OGL-UK-3.0 | conditional | Contains OS data © Crown copyright and database right {year}. Contains Royal Mail data © Royal Mail copyright and database right {year}. Source: Office for National Statistics licensed under the Open Government Licence v.3.0. |
| `ons-postcodes-ni` | S39 | national | postcode | LicenseRef-NI-End-User-Licence | blocked | Contains Land and Property Services data © Crown copyright and database right {year} |
| `geonames-<cc>` (38 rows, one per country) | S30 | geonames | place | CC-BY-4.0 | conditional | GeoNames (geonames.org), licensed under CC BY 4.0 |

## Options considered

| Option | For | Against |
|---|---|---|
| **Overture source by source, OSM as a separate gap layer, GeoNames for places (chosen)** | Largest permissive coverage; keeps share-alike away from the Overture-derived index; one place source everywhere | OSM layer needs counsel; some countries stay at place level at launch |
| Overture only, gaps left blank | No share-alike exposure at all | UK, IE, SE, HU, RO, GR and Bavaria would return nothing below place level |
| Merge OSM into the main index | Best coverage per country | Makes the whole index an ODbL Derivative Database (licence review, share-alike section) |
| Overture divisions for places | Admin hierarchy and boundaries in one theme | ODbL with OSM as primary source; blocked (S28) |

## Consequences

- The source seeder (#20) upserts one `DataSource` per entry in `sources`; staging (#22) maps
  each Overture row to one of them and holds back rows from blocked or unknown sources.
- The coverage page (#128) and `GET /v1/attribution` (#44) are generated from the same rows, so
  the level, known gaps and credits shown publicly are the ones recorded here.
- No source may be `pending` at launch. Today the seven OSM gap-layer rows are; launch needs
  either counsel's sign-off (rows become `conditional`) or the rows set to `blocked`, which drops
  those areas to the expected levels stated here.
- When an ingest issue changes a country's sources (for example #25 finding an open Bavarian
  source, or #27 finding a national register), it updates the JSON, this document and, for a new
  source, the licence review first.
- Re-read the Overture attribution page whenever the pinned release changes; a new, renamed or
  relicensed source needs a licence row before it can be added here.
