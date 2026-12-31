# Data source licences

- Status: draft decision table, awaiting owner sign-off in #10. Not legal advice.
- Issue: #10 (M10). Feeds #11 (coverage matrix), #23 to #27 (ingest), #29 (places), #33 (conflation),
  #44 (attribution output), #87 (customer terms) and #144 (permanent geocoding).
- Reviewed: 2026-12-01. Every licence page cited below was read on that date unless the row says
  otherwise.

**Read this first.** This review was written by an engineer, not a lawyer. Statements of what a
licence says are taken from the licence text and cited. Statements marked **Interpretation** are
my reading of how that text applies to MapsHQ (a paid public API that returns address results).
They are not advice and they are the places a lawyer should look first. Where I could not read a
licence, the row says so and the source is blocked until someone does.

## Summary

| Status | Rows | Meaning |
|---|---|---|
| Approved | 10 | May be ingested and served. No conditions beyond normal good practice (a courtesy credit). |
| Approved with conditions | 66 | May be ingested and served if the listed conditions are implemented (attribution text and placement, disclaimers, pass-through terms). |
| Blocked | 14 | Must not be ingested. Either the terms are incompatible with a paid API, no licence could be found, or the terms could not be read. |
| Needs counsel | 1 | The owner has decided to proceed (OSM gap layer, decision 2026-12-01), but a lawyer must review the ODbL isolation boundary before launch. |

Headline decisions:

1. **Overture addresses** is usable source by source. Its 41 countries are compiled from over 175
   sources, each under its own terms; there is no single licence for the theme. No address source
   in Overture is ODbL. Ingest must keep the Overture per-row source so blocked sources can be
   filtered out and attribution can be produced per result.
2. **OpenStreetMap** is used only as a separate, never-merged layer for the United Kingdom,
   Ireland, Sweden, Hungary, Romania and Bavaria (owner decision, 2026-12-01; it also named Greece,
   which no longer needs the layer since an open address source was found, S49). Individual
   API results from that layer carry the OSM credit and do not trigger share-alike; the OSM layer
   itself is an ODbL Derivative Database that we must be ready to publish under the ODbL. Bavaria
   does not meet the OSMF "at least a country" size for a regional cut. See
   [the share-alike question](#openstreetmap-and-the-share-alike-question).
3. **Overture divisions** (ODbL, OpenStreetMap is its primary source) is **not** used for places or
   for enriching address records. GeoNames (CC BY 4.0) is the place source for #29.
4. **Storing results** (#144): no approved source forbids a customer storing individual results.
   Several sources require the credit, a disclaimer or the licence terms to travel with the data,
   and the US NAD carries a mailing-list prohibition. The bigger open question is the reverse: our
   own "temporary use" terms may conflict with CC BY 4.0's ban on extra restrictions. That is
   question 3 for counsel.
5. Blocked: Michigan county sources (Kent, Allegan, Muskegon), US local sources whose own
   terms the owner has not accepted (S54 to S59), Yukon, Northern Ireland postcodes,
   Overture divisions and the other ODbL Overture themes for the search index.

## Status definitions and columns

- **Licence**: SPDX identifier where one exists. Where none exists a `LicenseRef-` id is proposed
  for `DataSource.licence` (#18).
- **Attribution and placement**: the credit line and where it must appear. "Response" means the
  per-result `sources[]` field and `GET /v1/attribution` (#44); "docs" means the public
  attributions page; "customer UI" means the customer must show it where results are displayed,
  which #87 must pass on in the customer terms.
- **Paid API**: whether the licence permits commercial use and serving the data to third parties
  through a paid API.
- **Customer storage**: whether API customers may store and redistribute results (feeds the
  `allows_permanent_storage` flag in #144), and what must travel with them.
- **Status** values are the four in the summary. `DataSource.status` uses `approved`,
  `conditional`, `blocked` and `counsel`; only `approved` and `conditional` are ingested.

## Decision table

Row ids (S01 to S92) are stable so ingest issues can cite them. S07, one row for six US publishers whose terms were
unread, was split into S54 to S59 on 2026-12-25.

### Overture addresses: North America

| Id | Source | Licence | Attribution and placement | Paid API | Customer storage | Status |
|---|---|---|---|---|---|---|
| S01 | US National Address Database (NAD), as included in Overture | US federal work, not subject to copyright (17 U.S.C. § 105). Proposed `LicenseRef-USGov-PD`. Overture labels it "NAD access and usage licence" | No legal credit requirement. Courtesy credit (Overture's line): "National Address Database (NAD) from the U.S. Department of Transportation". Response and docs. USDOT disclaimer ("as is", no warranty, not a legal description) in docs and customer terms | Yes: "available for re-use without limitation or restriction" | Yes. Customer terms must state that the data "is not intended for use as a mailing list" and is subject to state statutes that prohibit that use | Approved with conditions |
| S02 | US sources under CC0, PDDL or a public-domain mark: Los Angeles County, Fresno County, Santa Cruz County (CC0 marked "assumed" by Overture), Massachusetts (public domain), New Orleans (CC0), Lackawanna County, Napa County, San Francisco (PDDL) | `CC0-1.0`, `PDDL-1.0`, public domain | None required. Courtesy credit by county or city name in response | Yes | Yes, unrestricted | Approved |
| S03 | US sources under CC BY 4.0: Nevada County CA, Sacramento County CA, Hillsborough FL, Manatee FL, DeKalb GA, Clarke GA, Boise ID, Waupaca WI | `CC-BY-4.0` | Credit by county or city name, licence name and link. Response, docs. CC BY 4.0 § 3(a)(2) allows a link to a page that carries the full notices | Yes | Yes; the credit and licence notice must travel with shared copies (CC BY 4.0 § 3(a)) | Approved with conditions |
| S04 | US California (most counties) and Florida (most counties, Florida Department of Revenue files), "public domain by judicial interpretation / decision" per Overture, citing the Harvard state copyright resource | Public domain claim, not a licence. Proposed `LicenseRef-US-State-PD-Judicial` | Courtesy credit by county name (Overture's line, e.g. "Bradford County data from Florida Department of Revenue"). Response | Yes, if the public-domain reading holds. **Interpretation:** Overture relies on case law that county GIS data in these states is a public record without copyright; I did not read the cases | Yes, if the reading holds | Approved with conditions (counsel question 6) |
| S05 | US Minnesota (MnGeo) | No licence; MnGeo disclaimer. Proposed `LicenseRef-MnGeo-Disclaimer` | Courtesy credit "MnGeo". When data is shared, the sharer is responsible for including "appropriate content, limitation, warranty and liability information": carry the MnGeo disclaimer in docs and customer terms | Yes: users may use the data "for any purpose" | Yes, with the disclaimer passed on | Approved with conditions |
| S06 | US Michigan county licences: Allegan, Kent, Muskegon | County licence agreements. Proposed `LicenseRef-MI-County-Licence` | "Reproduced with permission granted by …" notice on any derivative work | Unclear. The Muskegon agreement (read) grants a "non-exclusive, limited, and revocable" licence, says "only the County and its agents shall have the right to alter … or otherwise modify the Data", requires indemnity for any third party's use of derivative works, and requires its disclaimer in every downstream use agreement. Kent and Allegan pages returned 403; Overture names them the same kind of "geospatial data license agreement" | No reliable answer: revocable, and modification is reserved to the county | Blocked |
| S54 | US Colorado, statewide address points (Governor's Office of Information Technology) | Publisher's own terms, not public domain as Overture and OpenAddresses say. Proposed `LicenseRef-Colorado-OIT` | "State of Colorado Public addresses were accessed on [DATE] from https://gis.colorado.gov/public/rest/services/Address_and_Parcel", in the application's documentation | Yes for applications, subscriptions included: "Commercial use of the data is allowed so long as the State of Colorado is attributed" | Unclear. "Resale of this data is strictly forbidden", which it explains as downloading, repackaging and reselling the service. Whether a customer's stored results or a bulk export count is not said | Blocked (read; needs an answer from the publisher or counsel question 9) |
| S55 | US Oregon, address points (GEOHub) | GEOHub Terms of Use, version 1.0. Proposed `LicenseRef-Oregon-GEOHub` | None required. Courtesy credit to the State of Oregon | Yes: "Use of the data, including for any commercial purpose, must not violate applicable laws or regulations". No release agreement is needed | Not named; no restriction found | Blocked (read, nothing found against it; owner to accept) |
| S56 | US Michigan, Oakland County | Open Data Terms of Use Agreement. Proposed `LicenseRef-Oakland-County-Open-Data` | None in the agreement; OpenAddresses marks a credit as required | Yes: users may "copy, modify, translate, adapt, distribute, sort, search, and reuse" the data for any lawful purpose | Yes, under the same sentence | Blocked (read; use accepts a duty to indemnify and defend the County, so the owner must accept it) |
| S57 | US Mississippi: MARIS, and county layers (DeSoto read) | MARIS parcel data: disclaimer only. County address points and DeSoto: no licence found | None found | MARIS parcel data: "There are no restrictions on the use of this data distributed by MARIS." County address points: no statement | As left | Blocked (which MARIS layer Overture's points come from is not confirmed, and DeSoto publishes no terms to back Overture's "no commercial usage restrictions") |
| S58 | US New York City address points | NYC Open Data Terms of Use, **not read** (403). Admin Code § 23-502(d), read in an unofficial copy, says public data sets are available without a licence requirement or restrictions on their use | The City may require source, version and modifications to be named | Likely, by the Admin Code | Likely, by the Admin Code | Blocked (terms unread: needs a person with a browser) |
| S59 | US Nevada, Carson City | Conditions on the dataset, no express grant | Must be "conspicuously credited to Carson City", with a notice that the City does not answer for its accuracy and that changes were made without it | Neither granted nor refused | Neither granted nor refused | Blocked (read; no grant, and use accepts a duty to indemnify the City with attorney's fees) |
| S60 | United States, City of Milwaukee (Master Address Index and Parcel Outlines on data.milwaukee.gov) | Creative Commons Attribution, version not stated (`LicenseRef-CC-BY`) | "City of Milwaukee, Master Address Index and Parcel Outlines, CC BY, modified by MapsHQ": credit, a link to the dataset and a notice of changes. Response, docs. The parcel file names owners, which are never read | Yes | Yes, credit travels | Approved with conditions |
| S61 | United States, Allegheny County PA with Pittsburgh (Property Assessments and Parcel Centroids, at the Western Pennsylvania Regional Data Center) | `CC0-1.0`, both files. The center made the centroids from the county's parcel map, whose own page names no licence | None required; courtesy credit "Allegheny County and the Western Pennsylvania Regional Data Center" | Yes | Yes | Approved |
| S62 | United States, Olmsted County MN with Rochester (address points the county shares through MnGeo) | No licence; MnGeo disclaimer, as S05. Proposed `LicenseRef-MnGeo-Disclaimer` | Courtesy credit "MnGeo and Olmsted County"; the disclaimer is carried in docs and customer terms, as S05 | Yes: users may use the data "for any purpose" | Yes, with the disclaimer passed on | Approved with conditions |
| S63 | United States, City of Alpharetta GA (address points) | `CC-BY-4.0` | "City of Alpharetta, GA, Address Points, CC BY 4.0, modified by MapsHQ": credit, licence link and a notice of changes. Response, docs | Yes | Yes, credit travels | Approved with conditions |
| S64 | United States, City of Johns Creek GA (address points) | `CC-BY-4.0` | "City of Johns Creek, GA, Address Points, CC BY 4.0, modified by MapsHQ": credit, licence link and a notice of changes. Response, docs | Yes | Yes, credit travels | Approved with conditions |
| S65 | United States, City of Sandy Springs GA (address points) | `CC-BY-4.0` | "City of Sandy Springs, Georgia, Address Points, CC BY 4.0, modified by MapsHQ": credit, licence link and a notice of changes. Response, docs | Yes | Yes, credit travels | Approved with conditions |
| S66 | United States, DeKalb County GA (address points) | `CC-BY-4.0` | "DeKalb County, GA, Address, CC BY 4.0, modified by MapsHQ": credit, licence link and a notice of changes. Response, docs | Yes | Yes, credit travels | Approved with conditions |
| S67 | United States, Athens-Clarke County GA (address points) | `CC-BY-4.0` | "Athens-Clarke County, GA, Address Point, CC BY 4.0, modified by MapsHQ": credit, licence link and a notice of changes. Response, docs | Yes | Yes, credit travels | Approved with conditions |
| S68 | United States, Ottawa County MI (address points) | The county's own open data terms: "a worldwide, royalty-free, non-exclusive, perpetual license to access, download, copy, modify, publish, distribute, and build derivative products or applications (including commercial applications)" | Credit "Data provided by Ottawa County, Michigan (Geospatial Insights & Solutions)", the date of retrieval and a notice of changes; no endorsement; no polling of its servers (a snapshot is read once). Response, docs | Yes | Yes, credit travels | Approved with conditions |
| S08 | Canada, Statistics Canada (Overture's national source) | Statistics Canada Open Licence (not the same text as `OGL-Canada-2.0`). Proposed `LicenseRef-StatCan-Open-Licence` | Exact notice: "Source: Statistics Canada, *product*, *reference date*. Reproduced and distributed on an 'as is' basis with the permission of Statistics Canada." For adapted data: "Adapted from Statistics Canada, *product*, *reference date*. This does not constitute an endorsement by Statistics Canada of this product." Response and docs | Yes: "use, reproduce, publish, freely distribute, or sell", sublicensing allowed on consistent terms | Yes. Customer terms must pass on the ban on merging or linking the data "with any other databases" to identify individuals, businesses or organisations | Approved with conditions |
| S09 | Canada, Québec (Ministère des Ressources naturelles et des Forêts) | `CC-BY-4.0` | "Government of Le ministère des Ressources naturelles et des Forêts" (Overture's line), licence link. Response, docs | Yes | Yes, credit travels | Approved with conditions |
| S10 | Canada, Yukon | Open Government Licence – Yukon, named on the dataset itself (read 2026-12-25). The licence page returned 403; not read | Unknown | Unknown | Unknown | Blocked (licence unread: needs a person with a browser) |
| S70 | Canada, Region of Peel ON with Mississauga, Brampton and Caledon (address points) | The Region's Open Data Licence, version 1.0, after the UK Open Government Licence: "worldwide, royalty-free, perpetual, non-exclusive license" to copy, publish, distribute, adapt and "exploit the Information commercially". Not for personal information | Optional; its own line is used: "Contains public sector Information made available under The Regional Municipality of Peel's Open Data Licence - Version 1.0." No suggestion of endorsement. Response, docs | Yes | Yes | Approved with conditions |
| S71 | Canada, Norfolk County ON (civic addresses) | The county's Open Data Licence Agreement: "worldwide, royalty-free, perpetual, non-exclusive licence", commercial use and adaptation included | Optional; its own line is used: "Contains public sector Information made available under Norfolk County's Open Data Licence", removed if the county asks. No suggestion of endorsement. Response, docs | Yes | Yes | Approved with conditions |
| S72 | Canada, City of Barrie ON (address points) | Open Government Licence - Barrie (Version 1.0): a worldwide, royalty-free, perpetual and non-exclusive licence, commercial use and adaptation included. No indemnity, no share-alike, not for personal information | Required: "Contains information licensed under the Open Government Licence – Barrie." No suggestion of endorsement. Response, docs | Yes | Yes | Approved with conditions |
| S73 | Canada, City of Kingston ON (civic address points) | City of Kingston Open Data Licence (Version 1.0): a worldwide, royalty-free, perpetual and non-exclusive licence, commercial use and adaptation included. No indemnity, no share-alike, not for personal information | Required: "Contains information licensed under the Open Data Licence – City of Kingston." No suggestion of endorsement. Response, docs | Yes | Yes | Approved with conditions |
| S74 | Canada, City of Kamloops BC (address points) | Open Government Licence - Kamloops (Version 1.0): a worldwide, royalty-free, perpetual and non-exclusive licence, commercial use and adaptation included. No indemnity, no share-alike, not for personal information | Required: "Contains information licensed under the Open Government Licence - Kamloops." No suggestion of endorsement. Response, docs | Yes | Yes | Approved with conditions |
| S75 | Canada, City of Nanaimo BC (address points) | Open Government Licence - Nanaimo (Version 2.0): a worldwide, royalty-free, perpetual and non-exclusive licence, commercial use and adaptation included. No indemnity, no share-alike, not for personal information | Required: "Contains information licenced under the Open Government Licence – Nanaimo." No suggestion of endorsement. Response, docs | Yes | Yes | Approved with conditions |
| S76 | Canada, City of Prince George BC (addresses) | Open Government License - City of Prince George (Version 2.0): a worldwide, royalty-free, perpetual and non-exclusive licence, commercial use and adaptation included. No indemnity, no share-alike, not for personal information | Required: "Contains information licensed under the Open Government License – City of Prince George." No suggestion of endorsement. Response, docs | Yes | Yes | Approved with conditions |
| S77 | Canada, City of Abbotsford BC (address points) | Open Government Licence - City of Abbotsford (Version 2.0): a worldwide, royalty-free, perpetual and non-exclusive licence, commercial use and adaptation included. No indemnity, no share-alike, not for personal information | Required: "Contains information licenced under the Open Government Licence – City of Abbotsford." No suggestion of endorsement. Response, docs | Yes | Yes | Approved with conditions |
| S78 | Canada, Region of Durham ON with Oshawa, Whitby, Ajax and Pickering (civic addresses) | The Regional Municipality of Durham's Open Data Licence (Version 1.0): a worldwide, royalty-free, perpetual and non-exclusive licence, commercial use and adaptation included. No indemnity, no share-alike, not for personal information | Optional, removed if the Region asks: "Contains public sector information made available under The Regional Municipality of Durham's Open Data Licence" No suggestion of endorsement. Response, docs | Yes | Yes | Approved with conditions |
| S79 | Canada, Province of Nova Scotia (civic address points) | Open Government Licence - Nova Scotia (Version 1.1): a worldwide, royalty-free, perpetual and non-exclusive licence, commercial use and adaptation included. No indemnity, no share-alike, not for personal information | Required: "Contains information licensed under the Open Government Licence – Nova Scotia" No suggestion of endorsement. Response, docs | Yes | Yes | Approved with conditions |
| S80 | Canada, Province of New Brunswick (civic addresses) | GeoNB Open Data Licence (Version 1.0): a worldwide, royalty-free, perpetual and non-exclusive licence, commercial use and adaptation included. No indemnity, no share-alike, not for personal information | Required: "Contains information licenced under the GeoNB Open Data Licence." No suggestion of endorsement. Response, docs | Yes | Yes | Approved with conditions |
| S11 | Mexico, INEGI | INEGI Términos de Libre Uso. Proposed `LicenseRef-INEGI-Libre-Uso` | Must credit INEGI as author and, where technically possible, "Fuente: INEGI, *product*" with the update date (Overture's credit names "Censos Económicos"). Must tell the end user about any analysis or transformation and not present it as INEGI's. Copies must not alter or remove INEGI's metadata. Response (credit and a "transformed by MapsHQ" note), docs | Yes: commercial exploitation "as an input to generate other products or services" is expressly allowed | Yes; credit and transformation notice should travel. INEGI may change the terms at any time; disputes go to Mexico City federal courts | Approved with conditions |
| S87 | Mexico, INEGI's directory of economic units (DENUE): the street, outside number and position of 6.1 million establishments, one file per state. Read are those only; not the name, owner, activity, phone, e-mail or website | INEGI Términos de Libre Uso, named as the licence in each file's metadata; as S11 | As S11: "Fuente: INEGI, *DENUE*" with the update date, and that MapsHQ transformed the data. Response, docs | Yes, as S11 | Yes; credit and transformation notice should travel | Approved with conditions |

### Overture addresses: Europe (including Greenland and the Faroe Islands)

| Id | Source | Licence | Attribution and placement | Paid API | Customer storage | Status |
|---|---|---|---|---|---|---|
| S12 | CC BY 4.0 national and regional registers: Austria, Belgium (Wallonia ICAR, Flanders Adressenregister, Brussels UrbiS), Czechia (ČÚZK), Finland (Syke), Germany (Bremen, Mecklenburg-Vorpommern, Lower Saxony, Schleswig-Holstein), Italy (ANNCSU), Latvia, Lithuania, Norway (Kartverket), Slovenia (GURS) | `CC-BY-4.0` | Credit as Overture lists it, licence link. Czechia additionally: "ČÚZK, *year*", data shared only with its metadata, adaptations described. Schleswig-Holstein: "©GeoBasis-DE/LVermGeo SH". Response, docs | Yes | Yes, credit travels | Approved with conditions |
| S13 | Spain (scne.es, IGN and regional co-producers) | `CC-BY-4.0` under the IGN licence conditions | IGN format: "*product* *date* CC-BY 4.0 scne.es"; for derived data "Obra derivada de …". The credit must be "visible together with the data"; a new web service built on modified data must put the credit in its service description and metadata. Response, `GET /v1/attribution`, docs; customer UI where results are displayed | Yes | Yes, credit travels | Approved with conditions |
| S14 | Germany, Datenlizenz Deutschland Namensnennung 2.0: Baden-Württemberg, Brandenburg, Hamburg, Rhineland-Palatinate, Saarland, Saxony, Saxony-Anhalt, Thuringia | `DL-DE-BY-2.0` | Provider name as specified, "dl-de/by-2-0" with a link to the licence text, dataset URI if given, and changes marked as such. Response, docs | Yes, including commercial use, merging and passing to third parties | Yes, source note travels | Approved with conditions |
| S15 | Germany, Datenlizenz Deutschland Zero 2.0: Berlin, Hesse, North Rhine-Westphalia | `DL-DE-ZERO-2.0` | None required. Courtesy credit | Yes | Yes | Approved |
| S16 | France (Base Adresse Nationale), French Polynesia, New Caledonia | `etalab-2.0` | Name the licensor and the date of last update (a URL that gives the credit suffices). Response, docs | Yes | Yes, credit travels | Approved with conditions |
| S17 | CC0 registers: Netherlands (BAG via PDOK/Kadaster), Estonia (Land Board), Luxembourg, Slovakia (Ministry of Interior) | `CC0-1.0` | None required. Courtesy credit | Yes | Yes | Approved |
| S81 | Estonia, the postcode of every address (address system ADS, Land and Spatial Development Board, monthly file) | `CC0-1.0`, as the national open data portal states for the address system and its extracts. Omniva sets the codes; the register holds and publishes them | None required. Courtesy credit | Yes | Yes | Approved |
| S82 | Ireland, National Placenames Gazetteer: centres of population and townlands (Tailte Éireann, formerly Ordnance Survey Ireland) | `CC-BY-4.0`, stated on each dataset's own page, with a disclaimer of errors and no further terms | "© Tailte Éireann", with the licence and that the names were recased and merged. Response, docs | Yes | Yes, with the credit | Approved with conditions |
| S18 | Denmark (Styrelsen for Dataforsyning og Infrastruktur, now Klimadatastyrelsen) | Vilkår for brug af frie geografiske data (1 December 2022). Proposed `LicenseRef-DK-Frie-Geodata` | "Indeholder data fra Styrelsen for Dataforsyning og Infrastruktur", plus dataset name and download date or "data service", "in a reasonable place suited to the medium". The agency name must appear on the front page of the service **if other sources are named there**. A copy of (or link to) the terms must be made available to third parties. Response, docs, and the front-page rule | Yes: worldwide, free, commercial and non-commercial, copy, distribute, modify and combine | Yes, but the same terms bind anyone the data is passed to: customer terms must carry the credit and link the Danish terms | Approved with conditions |
| S19 | Switzerland (swisstopo) | swisstopo terms for free geodata (OGD). Proposed `LicenseRef-swisstopo-OGD` | One of the prescribed credits, e.g. "Federal Office of Topography swisstopo" or "©swisstopo", on outputs and when passing data on. Response, docs | Yes, commercial use and redistribution expressly allowed | Yes, credit travels | Approved with conditions |
| S20 | Poland (address data under the Geodesy and Cartography Law) | INSPIRE code "no conditions apply". No SPDX id; proposed `LicenseRef-PL-NoConditions` | None required. Courtesy credit (Overture's line) | Yes. **Interpretation:** the INSPIRE code is a metadata statement, not a licence; I am relying on Overture's reading that Polish law releases this data without conditions | Yes | Approved |
| S21 | Portugal (Instituto Nacional de Estatística, Base Nacional de Moradas) | `CC-BY-4.0`. Overture states none; the publisher does, in its record in the national geodata catalogue (`1b772914-e3e9-4663-8557-a6aef5aa596a`): "Licença de utilização - CC-BY-4.0", "Acesso público sem restrições", as harvested by [dados.gov.pt](https://dados.gov.pt/datasets/base-nacional-de-moradas) on 2026-12-24 (#321) | Credit INE, name and link the licence, and say it was modified. Response, docs | Yes | Yes, credit travels | Approved with conditions |
| S22 | Serbia (Republički geodetski zavod via data.gov.rs) | Serbian Open Data Portal data licence. Proposed `LicenseRef-RS-Open-Data` | Name of the publishing body, the download date, the address where the data can be obtained, and any changes clearly indicated. Response (body, date, URL), docs | Yes, commercial use, adaptation and merging allowed | Yes, credit travels | Approved with conditions |
| S23 | Croatia (Državna geodetska uprava) | Croatian Open Licence (Otvorena dozvola). Proposed `LicenseRef-HR-Open-Licence` | The provider's attribution statement **and the date of its last update**, a link to the dataset URI, and any changes indicated. Default text if the provider gives none: "Contains public sector information licensed under the Open Data Licence" with a link. Response, docs | Yes: reproduce, distribute, combine, integrate into products | Yes, credit travels | Approved with conditions |
| S24 | Iceland: addresses (Staðfangaskrá, HMS) and postal city names (Byggðastofnun) | Icelandic re-use guidelines under Information Act 140/2012 (modelled on UK OGL v3). Proposed `LicenseRef-IS-Reuse-Guidelines` | State the source, suggested form "Byggir á upplýsingum frá *rights holder*". Byggðastofnun's line: "Byggt á gögnum frá Byggðastofnun". Response, docs | Yes, use "including for profit", copy, distribute, adapt | Yes, credit travels | Approved with conditions (the Byggðastofnun record itself was not read) |
| S25 | Liechtenstein (official addresses, Landesverwaltung) | ABI/OGD licence, version 2 (5 February 2021). Proposed `LicenseRef-LI-OGD-2.0`. The national open data portal states `CC-BY-4.0` for its data | "Liechtensteinische Landesverwaltung". Response, docs, with a link to the licence terms | Yes: commercial use, editing, combining and free redistribution allowed; no warranty | Yes, the credit and the terms (attached or linked) travel with redistributed data | Approved with conditions |
| S26 | Faroe Islands (Umhvørvisstovan) | Faroese Environment Agency terms. Proposed `LicenseRef-FO-Umhvorvisstovan` | "Data from the Faroese Environment Agency, Umhvørvisstovan", dataset name and download date or webservice; agency on the front page if other sources are named there; copy of or link to the terms for third parties. Response, docs | Yes, commercial use and redistribution allowed | Yes, terms travel | Approved with conditions |
| S27 | Greenland (Asiaq, Greenland Survey) | Asiaq geodata terms. Proposed `LicenseRef-GL-Asiaq` | "Contains data from Asiaq, Greenland Survey", dataset name and date or data service; Asiaq on the front page if other sources are named there; copy of or link to the terms for third parties. Response, docs | Yes, commercial use and redistribution allowed | Yes, terms travel | Approved with conditions |

### Places, boundaries and other Overture themes

| Id | Source | Licence | Attribution and placement | Paid API | Customer storage | Status |
|---|---|---|---|---|---|---|
| S28 | Overture divisions (admin areas, localities) | `ODbL-1.0` ("Because it includes OpenStreetMap data, the divisions theme is published under the ODbL"); primary source OSM, plus geoBoundaries | "© OpenStreetMap contributors, Overture Maps Foundation" | Yes in principle, but share-alike applies to any database built from it | Individual results yes; a stored collection may become a Derivative Database | Blocked for places and address enrichment (see [Overture divisions](#overture-divisions-and-base)) |
| S29 | Overture base, buildings, transportation themes | `ODbL-1.0` (OSM; buildings also Microsoft ML footprints under ODbL) | As S28 | Not needed for the search index | n/a | Blocked for the search index. Use for map tiles is out of scope here |
| S30 | GeoNames (gazetteer dumps, and the postal code file for the post town of a US ZIP code, #314, the former town of a Canadian postal code, #324, the municipality of a Finnish, Swiss, Luxembourg or Danish one, #319, or of a Portuguese one, and the post office of a Croatian one, #357, the municipality of a Serbian settlement, #361, the plain name of a Lithuanian village, #365, the postcode of a German, Italian or Serbian town that has only one, #348, and the hamlets and farms without a named street of Bavaria, #486, and Sweden, #487) | `CC-BY-4.0` | "You should give credit to GeoNames when using data or web services with a link or another reference to GeoNames." Response (places), docs. For the postal codes: "a link on your website to www.geonames.org is ok", given on the data sources page and in `/v1/attribution` | Yes, "commercial usage is allowed". We use the dumps, not the free web service with its credit limits | Yes, credit travels | Approved with conditions |
| S40 | Natural Earth admin-0 countries, 1:50m (country outlines for the coverage map, #128) | Public domain ("All versions of Natural Earth raster + vector map data found on this website are in the public domain"). Proposed `LicenseRef-PublicDomain` | None required; courtesy credit "Made with Natural Earth" on the data sources page. Drawn on the coverage map only, never joined to the search index | Yes | Yes | Approved |
| S48 | Overture places theme (points of interest, schema v2): one source per launch country, `overture-places-<cc>`, behind `types=poi` on suggest, search and reverse (#145) | `CDLA-Permissive-2.0` for the theme (Meta, Microsoft, PinMeTo, Krick, RenderSEO, DAC, BrightQuery, Birdeye, Uberall, OpenTravel Alliance); Foursquare OS Places records `Apache-2.0` ("Foursquare data was transformed to the Overture schema"); AllThePlaces records `CC0-1.0` | "Places from Overture Maps Foundation (CDLA Permissive 2.0), including data © Foursquare Labs, Inc. (Apache 2.0)" on every answer with a point of interest, in `/v1/attribution` with links to both licence texts, and in docs. CDLA Permissive 2.0 §2.1 lets data be shared "so long as the Data Recipient makes available the text of this agreement": the licence link travels with every answer. Foursquare's NOTICE asks an API to keep its full content in the developer documentation, with a notice of our changes: docs/api/pois.md | Yes. Permissive: no share-alike, no field-of-use limit; Results (§3.1) are unrestricted. Points of interest sit in the same collection as streets (nothing to keep apart). The street address and point of a business also give a house number where no register has one (#322): never the name, never a record Foursquare contributed to, so its NOTICE is not needed for that use, and credited with this source on every answer that uses it | Yes, credit travels; a customer that redistributes answers in bulk passes on the licence links (CDLA §2.1, Apache 2.0 §4) | Approved with conditions |

### OpenStreetMap

| Id | Source | Licence | Attribution and placement | Paid API | Customer storage | Status |
|---|---|---|---|---|---|---|
| S31 | OSM address layer for gap areas: United Kingdom, Ireland, Sweden, Hungary, Romania, Greece, Bavaria, and Philippines (Geofabrik `philippines-latest.osm.pbf`, #406). Separate layer, never merged, deduplicated or matched against other sources | `ODbL-1.0` | Credit "© OpenStreetMap contributors" linked to openstreetmap.org/copyright. "Geocoders that use OpenStreetMap data must credit OpenStreetMap", and so must applications that incorporate the geocoder: response (per result), docs, and customer UI via the customer terms | Yes, with the obligations in [the share-alike section](#openstreetmap-and-the-share-alike-question): we must offer the OSM layer (or the changes from OSM) under the ODbL | Individual results yes, no share-alike on the customer's database. Systematic harvesting of a region is not allowed (it would form a Derivative Database) | Needs counsel (owner decision 2026-12-01 to proceed; lawyer before launch) |
| S32 | OSM-derived routing (zig-routing graph), later milestone | `ODbL-1.0` | "© OpenStreetMap contributors" on every routing response and in docs (ADR 0006) | Yes. **Interpretation:** the graph is built from OSM alone by algorithm, which the (proposal-stage) Trivial Transformations guideline treats as adding nothing that must be shared; adding non-OSM data to the graph would change that | Route results are Produced Works; no storage restriction beyond credit | Approved with conditions |
| S41 | Timezone Boundary Builder (`timezones-with-oceans`, built from OSM boundaries; the timezone index behind `GET /v1/timezone`, #154) | `ODbL-1.0` | "Timezone boundaries from Timezone Boundary Builder, © OpenStreetMap contributors (openstreetmap.org/copyright), ODbL" on every `/v1/timezone` response, in the `datasets` of `/v1/attribution`, and in docs | Yes. The index (`timezones.sqlite`) is a Derivative Database: the boundaries recoded into bands by algorithm, nothing else added, kept apart from the search index and never joined to it. We offer it, or the build that makes it from the public release, under the ODbL on request | Answers are Produced Works: a zone name and offset per point, credit only. Systematic harvesting of the boundaries through the API is not allowed (it would rebuild the database) | Approved with conditions |
| S42 | Overture divisions (`division_area`, land areas of the launch countries) as a separate boundary layer: the boundary index behind `GET /v1/boundaries` and `include=boundaries`, #155 | `ODbL-1.0` (as S28) | "Boundaries from Overture Maps Foundation divisions, © OpenStreetMap contributors (openstreetmap.org/copyright), ODbL" on every `/v1/boundaries` response, in the `datasets` of `/v1/attribution`, and in docs | Yes. The index (`boundaries.sqlite`) is a Derivative Database: the areas simplified per level and recoded into bands by algorithm, kept apart from the search index and the places tier and never joined to either (no boundary value is written into an address, street or place record). We offer it, or the build that makes it from the public release, under the ODbL on request | Answers are Produced Works: the areas holding a point, credit only. `include=boundaries` adds them to a result at response time; they are never stored in the index or the result cache. Systematic harvesting of the areas through the API is not allowed (it would rebuild the database) | Approved with conditions |
| S43 | MapsHQ planet vector tiles (built weekly by planetiler from OpenStreetMap in the OpenMapTiles schema, served by the tiles Worker) as the data behind `GET /v1/tilequery`, #168 | `ODbL-1.0` (OSM); the OpenMapTiles schema asks for its own credit | "© OpenMapTiles (openmaptiles.org), © OpenStreetMap contributors (openstreetmap.org/copyright), ODbL" as `attribution` on every `/v1/tilequery` response, in the `datasets` of `/v1/attribution`, and in docs | Yes. The tiles are the same Derivative Database the map shows (built from OSM alone by algorithm); tilequery reads them and adds nothing to them. Nothing from a tile is written into an address, street or place record | Answers are Produced Works: at most 50 features near one point, credit only. Systematic harvesting of tile data through the API is not allowed (it would rebuild the database); the per-request limit, the 1 km radius cap and plan quotas bound it | Approved with conditions |

### US federal sources used directly

| Id | Source | Licence | Attribution and placement | Paid API | Customer storage | Status |
|---|---|---|---|---|---|---|
| S33 | USDOT National Address Database, direct download (for rows Overture omits, #23) | As S01 | As S01 | Yes | As S01 (mailing-list prohibition in customer terms) | Approved with conditions |
| S34 | Census TIGER/Line (street names, address ranges for interpolation, outlines of towns and ZIP code areas) | US federal work, not copyrighted. Proposed `LicenseRef-USGov-PD`. The legal chapter of the 2026 technical documentation (read 2026-12-25) says copyright protection is not available for US Government works and census materials may be reproduced freely, and asks that the Census Bureau be cited. "TIGER/Line" is a registered trademark that may not be part of a commercial product's name; whoever repackages the files is asked to say so visibly. The boundaries are for statistical purposes and are not legal land descriptions | Courtesy credit "U.S. Census Bureau, TIGER/Line®", and the trademark and disclaimer in the terms (#87). Do not use "TIGER" in a MapsHQ product or plan name. Interpolated results must be marked as such (#28) | Yes | Yes | Approved with conditions |

### Distributors

| Id | Source | Licence | Attribution and placement | Paid API | Customer storage | Status |
|---|---|---|---|---|---|---|
| S35 | OpenAddresses as a distributor | OpenAddresses does not relicense: "Individual sources will have their own licenses". Source definitions are `CC0-1.0`, the code `BSD-3-Clause` | Per source; OpenAddresses' licence summaries in the source JSON are best effort and are not authoritative | Per source | Per source | Approved with conditions: a source fetched through OpenAddresses is admitted only with its own row in this table (or a later addition), its licence read at the publisher. Any source flagged share-alike is blocked from conflation (#24, #33) |
| S49 | Greece (Hellenic Cadastre addresses on data.gov.gr, fetched through OpenAddresses as `gr/countrywide`) | `CC-BY-4.0` | "Hellenic Cadastre (Ελληνικό Κτηματολόγιο), data.gov.gr, CC BY 4.0, modified by MapsHQ": the licence asks for the credit, a link to it and a notice of changes. Response, docs. OpenAddresses joined the municipality names from the Ministry of Environment and Energy's boundaries | Yes | Yes, credit travels | Approved with conditions |
| S89 | Greek municipalities' own street numbering: Thessaloniki, Piraeus, Ilion, Chania, Keratsini-Drapetsona, Chalandri, Egaleo and Corfu, about 178,000 points from their map services | `CC-BY-4.0`, on each dataset's record from data.gov.gr. Some name where they took the points from (the Technical Chamber, the statistics office); the municipality is the publisher and licensor | "<municipality>, CC BY 4.0, modified by MapsHQ". Response, docs | Yes | Yes, attribution travels | Approved with conditions |
| S88 | Sofia's address register (GIS-Sofia for Sofia Municipality): 125,245 official addresses with a point | `CC BY`, no version, on the dataset's record. The city is drafting new terms for its open data: read them again before a new snapshot | "Столична община (Sofia Municipality), urbandata.sofia.bg, CC BY, modified by MapsHQ". Response, docs | Yes | Yes, attribution travels | Approved with conditions |

### State open data used directly

| Id | Source | Licence | Attribution and placement | Paid API | Customer storage | Status |
|---|---|---|---|---|---|---|
| S53 | Bavaria (Bayerische Vermessungsverwaltung, ATKIS Basis-DLM: named roads, municipalities and settlements of the state's landscape model; no house-level addresses) | `CC-BY-4.0` | "Geobasisdaten: Bayerische Vermessungsverwaltung – www.geodaten.bayern.de", the form the state's FAQ gives for modified data, with a link to the licence and a notice of changes. Response, docs. The credit must not suggest the state endorses MapsHQ | Yes, "sogar kommerziell" | Yes, credit travels | Approved with conditions |

### Street names in a second language

Names only (#257): the street's other official name is searched and shown, no address is taken.

| Id | Source | Licence | Attribution and placement | Paid API | Customer storage | Status |
|---|---|---|---|---|---|---|
| S50 | UrbIS vector data of the Brussels-Capital Region (Paradigm), address layer: French and Dutch names of streets and their municipalities | `CC0-1.0`: "no conditions for reuse, the data is in the public domain" (stated by the download service for all its layers) | None required. Courtesy credit "Street names from UrbIS (Paradigm, Brussels-Capital Region)". Docs | Yes | Yes, unrestricted | Approved |
| S51 | Helsinki metropolitan area address catalogue (cities of Helsinki, Espoo, Vantaa and Kauniainen, on Helsinki Region Infoshare): Finnish and Swedish street names. No longer read: S83 has the whole country | `CC-BY-4.0` | "Street names from the Helsinki metropolitan area address catalogue, cities of Helsinki, Espoo, Vantaa and Kauniainen (Helsinki Region Infoshare), CC BY 4.0, modified by MapsHQ". Coverage page, attribution endpoint, docs | Yes | Yes, credit travels | Approved with conditions |
| S52 | Official street register of South Tyrol (Stradario ufficiale, Provincia autonoma di Bolzano), address layer: Italian and German names of streets and their municipalities | `CC0-1.0` (stated by the province's open data catalogue) | None required. Courtesy credit "Street names from the official street register of South Tyrol (Provincia autonoma di Bolzano / Autonome Provinz Bozen)". Docs | Yes | Yes, unrestricted | Approved |
| S83 | Finland, addresses of buildings (Rakennusten osoitetiedot, Digital and Population Data Services Agency), the last open file of 3 February 2025 as kept by FUNET: Finnish and Swedish names of streets by postcode and municipality | `CC-BY-4.0` | "Street names from Rakennusten osoitetiedot (Digital and Population Data Services Agency, 3 February 2025), CC BY 4.0, modified by MapsHQ". Coverage page, attribution endpoint, docs | Yes | Yes, credit travels | Approved with conditions |

### Streets people know

A sign of how well known a street is (#328), for the order of streets of one name: no name, address or place is taken from it.

| Id | Source | Licence | Attribution and placement | Paid API | Customer storage | Status |
|---|---|---|---|---|---|---|
| S69 | Wikidata: streets and squares of the launch countries, their names and position, and how many Wikipedia articles there are about each. Not the articles, which are `CC-BY-SA-4.0` | `CC0-1.0` for all structured data in the main namespace (https://www.wikidata.org/wiki/Wikidata:Licensing) | None required. Docs | Yes | Yes, unrestricted | Approved |

### United Kingdom open data

| Id | Source | Licence | Attribution and placement | Paid API | Customer storage | Status |
|---|---|---|---|---|---|---|
| S36 | OS Open Names (Great Britain: streets, settlements, postcodes; no house-level addresses) | `OGL-UK-3.0` (OS OpenData) | "Contains OS data © Crown copyright and database right *year*". Because the product carries postcodes, also add the Royal Mail line from S37 (**interpretation**: OS lists the Royal Mail line only for Code-Point Open; including it here is the cautious choice). Response, docs | Yes, "in any way and for any purpose" | Yes, attribution travels (OGL v3: "acknowledge the source … by including or linking to any attribution statement") | Approved with conditions |
| S86 | Ireland, valuation list: addresses of 156,000 commercial properties (Tailte Éireann, formerly the Valuation Office), one request per council. Asked for are the address lines and the point; not the valuation or the use. The Eircode is not asked for: that database is not Tailte Éireann's to license | `CC-BY-4.0`, stated on the dataset's page on data.gov.ie, a high-value dataset under EU regulation 2023/138; the service itself states no terms | "© Tailte Éireann", with the licence and that the addresses were adapted. Response, docs | Yes | Yes, attribution travels | Approved with conditions |
| S84 | Northern Ireland: OSNI Open Data, Gazetteer, Streetnames (Land & Property Services: 25,643 streets with a point), and Settlement Development Limits 2015 (NISRA: 527 outlines), both on OpenDataNI | `OGL-UK-3.0`, stated on each dataset's own page | "Contains public sector information licensed under the Open Government Licence v3.0", with both publishers named (neither page gives a line of its own). Response, docs | Yes | Yes, attribution travels | Approved with conditions |
| S85 | Food Hygiene Rating Scheme (Food Standards Agency): the addresses of 617,000 premises that sell or serve food, one file per local authority. Read are the house number, the street and the position; not the name, the rating, the phone number or the postcode | `OGL-UK-3.0`, stated in the site's terms and conditions | "Contains public sector information licensed under the Open Government Licence v3.0", with the agency named. The scheme's name and rating images are not used. Response, docs | Yes | Yes, attribution travels | Approved with conditions |
| S37 | OS Code-Point Open (GB unit postcode centroids; Northern Ireland not included) | `OGL-UK-3.0` | "Contains OS data © Crown copyright and database right *year*", "Contains Royal Mail data © Royal Mail copyright and Database right *year*", "Contains National Statistics data © Crown copyright and database right *year*". Response, docs | Yes | Yes, statements travel | Approved with conditions |
| S38 | ONS postcode products (ONSPD, NSPL), Great Britain postcodes | `OGL-UK-3.0`, derived from Code-Point Open | "Contains OS data © Crown copyright and database right *year*", "Contains Royal Mail data © Royal Mail copyright and database right *year*", "Source: Office for National Statistics licensed under the Open Government Licence v.3.0". Response, docs | Yes | Yes, statements travel | Approved with conditions |
| S39 | ONS postcode products, Northern Ireland postcodes (BT) | Northern Ireland End User Licence: internal business use only; commercial use needs a separate Land and Property Services licence | n/a | No | No | Blocked (strip `BT` rows at staging; #26 records NI as not covered unless the OSM layer or a licence covers it) |

### IP geolocation (#157, ADR 0010)

Worldwide databases behind `GET /v1/ip` and `proximity=ip`, merged into one local file that never
leaves our servers (`app/Data/Ip`). Each answer comes whole from one dataset and names it, with its
licence, in `sources`.

| Id | Source | Licence | Attribution and placement | Paid API | Customer storage | Status |
|---|---|---|---|---|---|---|
| S44 | IP2Location LITE DB11 (IPv4 and IPv6 CSV; leads the location layer), twice monthly | `CC-BY-SA-4.0`. IP2Location's LITE agreement (v1.1) names DB11 among the "CC BY-SA 4.0 Databases" that are "governed exclusively by" CC BY-SA 4.0, outside the agreement and its §5(c) "Competing Services" clause | "MapsHQ uses the IP2Location LITE database for IP geolocation" linked to ip2location.com, the form the DB11 page gives: in `attribution` of every `/v1/ip` answer read from it, in the `datasets` of `/v1/attribution`, and in docs | Yes: "free for personal or commercial use" under CC BY-SA 4.0. **Interpretation:** the merged database is Adapted Material and is never shared; if it ever is (self-hosted, #199) it goes out under CC BY-SA 4.0 | Yes. Answers read from it are shared under CC BY-SA 4.0: credit and licence travel with them (`sources[].license`), and a customer may reuse them on the same terms | Approved with conditions |
| S45 | DB-IP IP to City Lite (fills the location layer where DB11 has no city), monthly | `CC-BY-4.0` | "IP Geolocation by DB-IP" linked to db-ip.com, which DB-IP asks for on pages that display or use results: in `attribution` of every answer read from it, in `/v1/attribution`, in docs, and passed on to customers in the terms (#87) | Yes: CC BY 4.0 has no non-commercial or share-alike term | Yes, with the credit. No extra restriction may be added (CC BY 4.0 § 2(a)(5)(B); counsel question 3) | Approved with conditions |
| S46 | IP2Location ASN LITE (leads the network layer: AS number and name) | `CC-BY-SA-4.0`, on the same terms as S44 (named in the same "CC BY-SA 4.0 Databases" definition) | "MapsHQ uses the IP2Location ASN LITE database for autonomous system lookup" linked to ip2location.com (LITE agreement §3(2)): in every answer read from it, in `/v1/attribution`, in docs | Yes, as S44 | As S44 | Approved with conditions |
| S47 | DB-IP IP to ASN Lite (fills the network layer), monthly | `CC-BY-4.0` | As S45 | Yes, as S45 | As S45 | Approved with conditions |

### Philippines open data (#406)

| Id | Source | Licence | Attribution and placement | Paid API | Customer storage | Status |
|---|---|---|---|---|---|---|
| S90 | Philippine Statistics Authority (PSA), Philippine Standard Geographic Code (PSGC): official 10-digit codes and names for Regions, Provinces, Highly Urbanized Cities, Cities/Municipalities and Barangays | No licence stated on the PSGC publication page itself (PSA OpenSTAT tables state `CC-BY-4.0`, RA 8293 § 176.1 covers government works; proposed `LicenseRef-PHGov-PD` pending human licence review) | Courtesy credit "Philippine Statistics Authority (PSA), PSGC" once cleared | Unverified until licence is confirmed | Unverified | Blocked (no licence stated on PSGC download page; first PH release uses GeoNames S30 barangays/places until reviewed) |
| S91 | PhilGIS open geospatial administrative and barangay datasets (derived from PSA and NAMRIA data) | `CC-BY-4.0` claimed by PhilGIS, but derived from NAMRIA Geoportal whose terms are noted on the OSM wiki as restricting commercial use | n/a | No (upstream NAMRIA commercial restriction) | No | Blocked (upstream NAMRIA commercial terms not cleared for paid API) |
| S92 | OpenAddresses Philippines (`ph/*` municipal and regional open address layers, distributed via OpenAddresses under S35) | Per-publisher licence (`LicenseRef-OpenAddresses-PH`); share-alike and OSM-derived layers excluded from conflation per S35 | Per publisher once pinned with SHA-256; courtesy credit "OpenAddresses Philippines contributors" | Pending per-publisher review before pinning archive SHA-256 | Pending per-publisher review | Blocked (pin reviewed non-share-alike PH publisher files before enabling ingestion) |

## OpenStreetMap and the share-alike question

The issue asks for an explicit answer to whether OSM can be served as a separate regional cut
without merging, and what a paid API over it requires. This section gives the answer and the
reasoning. The reasoning rests on the ODbL text and on OSMF community guidelines, which are the
OSMF's published view and are not binding on a court. It is the main item for counsel.

### What the ODbL says

- A **Derivative Database** is a database based on the original, including one made by extracting
  or re-using a substantial part of its contents. If it is **publicly used** it must be offered under
  the ODbL (§ 4.4).
- A **Produced Work** is a work (an image, text, sounds) that results from using the whole or a
  substantial part of the database. Publicly using one needs a notice (§ 4.3) and, if it comes from a
  Derivative Database, triggers § 4.6: recipients must be offered the Derivative Database, or a file
  describing the changes, in machine-readable form, free over the internet.
- "Publicly" means anyone other than you or entities you control. Our API customers are the public.
- A **Collective Database** includes the database unchanged as one part of a collection of
  independent databases. Share-alike does not extend to the other parts (§ 4.5(a)).

### What the OSMF guidelines add

- **Geocoding guideline** (endorsed 2017-08-24). Individual geocoding results are insubstantial
  extracts: they may be stored temporarily or permanently, alongside proprietary or third-party
  data, without share-alike reaching that other data. "Geocoders that use OpenStreetMap data must
  credit OpenStreetMap", and so must applications that incorporate a geocoder. Geocoding against a
  modified (derivative) OSM database triggers share-alike on that database but not on the
  individual results. Systematic reverse-engineering of OSM through repeated queries creates a
  Derivative Database. A collection of results stays insubstantial only if it holds names,
  addresses and coordinates and is not a systematic attempt to collect all or substantially all of a
  feature type in a city-sized or larger area.
- **Collective Database guideline** (endorsed 2016-06-17). OSM and non-OSM data are independent
  when, within the same regional cut, each data type is entirely OSM or entirely non-OSM, and the
  datasets do not reference each other except in ways the guideline allows. Matching or merging
  duplicates between OSM and non-OSM data is not covered and may put the non-OSM data under
  share-alike.
- **Regional Cuts guideline** (endorsed 2014-06-06). Written for 2D maps (Produced Works). A regional
  cut must have a clear boundary, no holes, and be **at least a country**; smaller areas are "still
  under discussion"; cherry-picking areas because OSM is good there is discouraged.
- **Produced Work guideline** (endorsed 2014-06-06). The test is intent: if a published result "is
  intended for the extraction of the original data", it is a database, not a Produced Work. It does
  not mention APIs or JSON.
- **Substantial guideline** (endorsed 2014-06-06). Under 100 features, one-off, is insubstantial;
  repeated small extractions count as one large extraction.

### Answer

1. **Is an API response a Produced Work or a Derivative Database?** Neither label fits cleanly.
   **Interpretation:** under the Geocoding guideline, a single typeahead or geocoding response is an
   insubstantial extract. It needs the OSM credit but does not carry share-alike to the customer's
   own data. A bulk or batch endpoint that returns a whole region from the OSM layer is the
   "intended for extraction" case and would be distributing a Derivative Database. So batch,
   export and permanent-storage features must not return OSM-layer results in bulk (see
   [Storing results](#storing-results-144)).
2. **Is the OSM layer itself a Derivative Database?** Yes. **Interpretation:** we normalise,
   parse and index OSM addresses and attach a MapsHQ id. Some of that is the kind of algorithmic
   reformatting the Trivial Transformations guideline describes, but that guideline is still at the
   proposal stage (its own page says so, although the OSMF index lists it among endorsed
   guidelines), and any manual correction or added non-OSM data is not trivial. We serve results
   from it publicly, so § 4.6 applies: **we must be ready to offer the OSM-layer database (or a
   description of our changes) under the ODbL**, free, in machine-readable form. Plan for a
   published ODbL extract of the OSM layer per release, linked from `GET /v1/attribution`.
3. **When is share-alike triggered on the rest of MapsHQ?** If OSM data is merged, matched or
   deduplicated against Overture or any other source, or if non-OSM data is used to correct or fill
   holes in the OSM layer (the Horizontal Layers guideline lists "adding … from non-OSM sources
   based on comparison with OSM layers" as triggering share-alike). The owner's rule that the OSM
   layer is never merged is therefore load-bearing. Concretely:
   - #33 must not match, dedupe or conflate OSM-layer records against other sources, and must
     not use the OSM layer to decide which non-OSM records to keep.
   - Within a gap area, addresses come only from OSM (all-OSM per data type). Do not add Overture
     or OpenAddresses addresses inside a gap area once OSM is used there.
   - Locality and postcode fields added to OSM addresses from GeoNames or OS Open Names are a
     property added wholly from non-OSM data, which the Collective Database guideline allows.
     **Interpretation:** this is the restaurant phone-number example, but it is the closest call in
     the design; flag it to counsel.
4. **Bavaria.** Bavaria is a German Land, not a country, so it does not meet the Regional Cuts
   guideline's minimum size, and choosing it because Overture lacks it looks like the cherry-picking
   the guideline warns about. **Interpretation:** the Regional Cuts guideline is about maps; for the
   search index the better footing is the Collective Database test (all-OSM addresses inside
   Bavaria, no references to the rest of Germany). Still, counsel should confirm. #25 settled
   on 2026-12-25 that the state sells its house coordinates; its streets are open and need no OSM (S53). Before that: an LDBV 2025 leaflet mentions
   CC BY 4.0 and CC BY-ND 4.0 open data, and a 2026 Munich appeal court ruling went against the
   state in a dispute over reuse of central house-coordinate data, but I found no clear statement
   that Bavarian house coordinates are open. If they are, OSM is not needed there.
5. **EU gap countries.** Before using OSM in Ireland, Sweden, Hungary or Romania, #27 should
   check whether the national address register is now published as an EU high-value dataset
   (Implementing Regulation (EU) 2023/138 applies from 9 June 2024 and covers geospatial data). I
   could not read the regulation text (EUR-Lex refused automated access), so I have not confirmed
   whether it requires a CC BY 4.0-compatible licence for addresses; my understanding is that it
   does. An open national register would be preferable to OSM in every case. Greece now has one
   (S49), so it is out of the OSM layer.
6. **What the paid API must do for the OSM layer:** credit OSM on every response that contains an
   OSM-layer result and in docs; require customers (in #87) to show the OSM credit where they
   display such results; publish the ODbL extract; keep the layer unmerged; exclude OSM-layer
   results from bulk export and from any response format intended for extraction.

## Overture divisions and base

The divisions theme is ODbL and OSM is its primary source. Using it to give Overture addresses a
locality, region or admin hierarchy would put OSM-derived values into otherwise non-OSM address
records. **Interpretation:** that is the "property derived from OSM" case, and combined with
matching (point-in-polygon against OSM boundaries) it risks making the address index a Derivative
Database. Decision: GeoNames alone is the base for places (#29), and admin hierarchy comes from
GeoNames admin codes and the address sources' own fields. Overture divisions may be reconsidered
later as a separate, never-joined layer (for example a boundaries endpoint), with its own row.
That is S42: `GET /v1/boundaries` (#155) answers from a separate boundary index built from
`division_area`, on the same terms as the timezone index (S41). Nothing from it reaches the search
index or the places tier, so S28 stays blocked for places and address enrichment.
geoBoundaries (CC BY 4.0 at theme level) could replace divisions for boundaries, but its
per-boundary sources include OSM in some countries; it needs its own review before use (#155).

## Attribution design (for #44)

Requirements that drive the design, collected from the rows above:

- **Per-result source.** Every result carries `sources[]` with the source id, the credit line, the
  licence id and a link. CC BY 4.0 § 3(a)(2) accepts a link to a resource with the full notices,
  so a per-result id plus `GET /v1/attribution` and a public attributions page meets CC BY,
  OGL v3 ("you may include a URI or hyperlink to a resource that contains the required attribution
  statements"), Etalab 2.0 and DL-DE-BY-2.0. **Interpretation:** a per-result source is sufficient
  for these; it is not sufficient alone for the rows below.
- **Dates and URLs in the credit:** Croatia (date of last update), Serbia (download date and URL),
  Denmark, Faroe Islands, Greenland (dataset name and download date), Etalab (date of last update),
  INEGI (update date), Statistics Canada (reference date). The build must record these per source
  per release.
- **Change notices:** DL-DE-BY-2.0, Croatia, Serbia, INEGI, Statistics Canada ("Adapted from …")
  and IGN ("Obra derivada de …") require that modified data be marked. Normalised addresses are
  modified data, so the credit says "adapted" or equivalent.
- **Front-page rule:** Denmark, Faroe Islands and Greenland require the agency on the front page
  of the service if other sources are named there. Simplest compliance: name no sources on the
  mapshq.com front page and link "Data sources" from the footer to the attributions page; or, if
  sources are ever named on the front page, include these three.
- **Terms that travel:** Denmark, Faroe Islands and Greenland require a copy of or link to their
  terms for third parties; MnGeo, USDOT and INEGI disclaimers; Statistics Canada's no-identification
  rule; NAD's mailing-list prohibition. These go into the customer terms (#87) and the attributions
  page.
- **Customer UI:** OSM (applications incorporating a geocoder must credit OSM) and IGN Spain
  (credit "visible together with the data") require the customer to show the credit where results
  are displayed. #87 must make that a customer obligation; the ts-maps geocoder control can show it
  automatically.
- **Overture credit.** Overture asks publications to cite "Overture Maps Foundation,
  overturemaps.org"; include it on the attributions page.

## Storing results (#144)

- **No approved source prohibits a customer from storing individual results.** For
  `allows_permanent_storage`, every approved or conditional row in this table may be `true`, with
  the attribution and pass-through terms in the row travelling with the stored data.
- **Exceptions and limits:**
  - S31 (OSM layer): individual results may be stored; a stored collection that systematically
    covers a city-sized or larger area is a Derivative Database. Permanent and batch responses
    should include OSM-layer results only per individual lookup, with a customer-terms ban on
    systematic harvesting. Mark `allows_permanent_storage` true with a `bulk: false` limit, or
    exclude the OSM layer from `POST /v1/batch` with `permanent=true`.
  - S01 and S33 (NAD): storage allowed; customer terms must forbid mailing-list use.
  - S08 (Statistics Canada): storage allowed; customer terms must forbid linking to identify
    individuals or businesses.
  - Blocked rows are never served, so they never reach storage.
- **The reverse problem (important).** CC BY 4.0 § 2(a)(5)(B) forbids imposing "any additional or
  different terms or conditions" on recipients that restrict the licensed rights, and the ODbL
  § 4.7(a) has a similar clause (§ 4.7(c) does allow keeping a database behind access control,
  such as a paid key, as long as licensed rights are not restricted). #144 assumes default results are "temporary use" and that storage is
  a paid entitlement. **Interpretation:** a contract that stops a customer from storing results
  derived from CC BY or ODbL data may be read as an additional restriction on that data. Services
  commonly frame such limits as terms of the API service (rate and caching rules, priced
  entitlements) rather than as restrictions on the data, but I do not know whether that framing
  holds. This is counsel question 3, and its answer may change #144's pricing model.

## Overture alpha risk and fallback

Risk, as of 2026-12-01:

- The addresses theme is **alpha**, released monthly. Overture's addresses guide (updated
  2026-11-18) says attributes vary by source, point placement varies (building centroid, entrance,
  road point, parcel centroid), IDs change whenever any attribute or location changes, address
  IDs are not in the GERS registry, and no bridge files exist. The schema has changed before (#10
  notes this) and can change again.
- Source lists change between releases: a source can be added, dropped or relicensed without
  notice, and its licence terms can change (Denmark, INEGI and Statistics Canada all reserve the
  right to change terms).
- Some licence links on Overture's attribution page are stale (the Danish link returned 404; the
  current text is at the agency's new host) and it lists none for Portugal, whose publisher does (S21).

Mitigations and fallback:

1. **Per-source gate each release.** Staging reads the Overture `sources` per row and maps it to a
   `DataSource` row; any source not in this table (new or renamed) is held back and reported, not
   ingested. A licence change for an existing source is caught by a monthly check of the Overture
   attribution page diffed against this table.
2. **Pin releases.** Build from a pinned Overture release; advance only after the schema check (#21)
   passes. Keep the last good release's artifacts so a bad release never reaches production.
3. **Own ids.** Never expose Overture address IDs as MapsHQ ids; derive our own stable ids (#33).
4. **Fallback to the original publishers.** Almost every Overture address source is an official
   register or an OpenAddresses-distributed source that we can fetch directly under the same
   licence (NAD directly, BAN, BAG, Statistics Canada, the German Länder, and so on). If Overture
   drops the theme, changes it incompatibly, or stalls, the fallback is to ingest the same sources
   from their publishers, through OpenAddresses where it already has the source definition. The
   table rows already describe those licences, so the fallback does not need a new licence review,
   only new mappings. Keep the staging schema source-agnostic (#21) so this stays a mapping job.

## Effect on ingest issues

| Issue | Rows it may use | Notes |
|---|---|---|
| #23 United States | S01 to S05, S33, S34, S35 (approved US sources only), S60 to S68 | S06 and S54 to S59 blocked; NAD mailing-list rule into #87 |
| #24 OpenAddresses, European gaps | S35, S49 (Greece) | Each OpenAddresses source still needs its own row |
| #25 Germany and Bavaria | S12, S14, S15, S53 (Bavaria's streets), S31 (Bavaria's house numbers only) | Bavarian house coordinates are sold, not open (checked 2026-12-25) |
| #26 United Kingdom | S36, S37, S38, S31; S39 blocked | Northern Ireland postcodes stripped |
| #380 Houses of the United Kingdom | S85, S48 | Numbers for streets known from S36 and S84, approximate; nothing about the business is kept |
| #385 Registers of European cities | S88, S89 | One row for Sofia, one for eight Greek municipalities; each city has its own credit |
| #383 Houses of Mexico | S87, S11 | Numbers for streets known from S11, approximate; nothing about the establishment is kept |
| #381 Ireland's streets and houses | S86, S48, S82 | Streets, numbers and points of the valuation list; the town from its line and the gazetteer; answered as approximate; no Eircode |
| #379 Northern Ireland's streets | S84 | Streets with the town around them; no postcode |
| #27 IE, SE, HU, RO, GR | S49 for Greece; S31 for the others, unless a national register is found under an approved licence | Check EU high-value address datasets first |
| #29 Places | S30; S28 blocked | GeoNames only |
| #33 Conflation | All except S31 | S31 is never matched or merged |
| #323 Streets and houses in Sweden, Hungary, Romania, Bulgaria, Ireland, Cyprus and Malta | S48, without Foursquare's records | Number, street, town, postcode and point of businesses; answered as approximate, credited to `overture-business-<cc>` |
| #348 Postcodes of German, Italian and Serbian addresses without one | S30; S48, without Foursquare's records | The code of the town where the nearest businesses confirm it, or the one they all give; nothing else of a business is read |
| #322 House numbers from business addresses | S48, without Foursquare's records | Attached to streets of the build, answered as approximate, credited to `overture-places-<cc>` |
| #348 Postcodes of Estonian addresses | S81 | The postcode only; the address and position in the file say which address it belongs to |
| #356 Villages and townlands | S30, S82 | GeoNames' whole country tables beside `cities500`; Ireland's towns and townlands from its national gazetteer |
| #328 Streets people know | S69 | Counts of articles only, for the order of results; never shown |
| #331 Canadian municipalities' own files | S70 to S80 | Credit given, also where optional; nothing that suggests endorsement |
| #145 Points of interest | S48 | Open, named, categorized places above the confidence and importance cut-offs; Foursquare's NOTICE in docs/api/pois.md |

## Questions for counsel

1. **OSM gap layer (S31).** Is our reading right that individual typeahead and geocoding responses
   from a separate OSM-derived index are insubstantial extracts (credit only), that the index
   itself is a Derivative Database we must offer under the ODbL, and that share-alike does not
   reach the Overture-derived index as long as nothing is matched or merged? Does adding locality
   and postcode fields from GeoNames or OS Open Names to OSM addresses change that?
2. **Bavaria.** Does using OSM for one German Land (smaller than the "at least a country" regional
   cut size) while the other Länder use official data create any share-alike exposure for the
   German official data?
3. **Temporary-use terms versus CC BY 4.0 and ODbL.** Can our customer terms limit storage of
   results by default and sell permanent storage as an entitlement (#144) without breaching CC BY
   4.0 § 2(a)(5)(B) and ODbL § 4.7 for CC BY and ODbL sources?
4. **Pass-through terms.** Is a link in the customer terms enough to satisfy the Danish, Faroese and
   Greenlandic requirement to make their terms available to third parties, and the MnGeo and
   Statistics Canada pass-through conditions?
5. **US NAD.** Is the USDOT statement that the NAD "is subject to individual state statutes that
   prohibit its use as a mailing list" a restriction we must impose on customers, and does the
   indemnity sentence on the disclaimer page bind us when we use the data?
6. **California and Florida.** Is it safe to treat county address data in California and Florida
   as public domain on the strength of the case law Overture cites, for a commercial service?
7. **Michigan counties (S06).** Is there any way to use Kent, Allegan and Muskegon data given
   revocable licences that reserve modification to the county? (Only worth asking if NAD does not
   cover these counties.)
8. **Spain.** Is a per-result credit in the API response plus a customer obligation to display it
   enough for IGN's requirement that the credit be "visible together with the data"?
9. **Colorado (S54).** Does letting a customer store results, or export a batch of geocoded
   addresses, count as the resale that the State's terms forbid?

## Sources read (2026-12-01)

Overture and OpenAddresses:

- Overture licensing and attribution: https://docs.overturemaps.org/attribution/
- Overture addresses guide (page updated 2026-11-18): https://docs.overturemaps.org/guides/addresses/
- Overture divisions guide (page updated 2026-09-23): https://docs.overturemaps.org/guides/divisions/
- OpenAddresses README, licence section: https://github.com/openaddresses/openaddresses#license
- OpenAddresses site: https://openaddresses.io/

Licences and terms:

- CC BY 4.0 legal code: https://creativecommons.org/licenses/by/4.0/legalcode.en
- ODbL 1.0: https://opendatacommons.org/licenses/odbl/1-0/
- Datenlizenz Deutschland Namensnennung 2.0: https://www.govdata.de/dl-de/by-2-0
- Licence Ouverte / Etalab 2.0: https://github.com/etalab/licence-ouverte/blob/master/LO.md
- UK Open Government Licence v3.0: https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/
- Denmark, Vilkår for brug af frie geografiske data (1 December 2022), at Klimadatastyrelsen's host:
  https://cdn1.gopublic.dk/klimadatastyrelsen/Media/638052180760639799/Vilk%C3%A5r%20for%20brug%20af%20frie%20geografiske%20data,%20opdateret%20november%202022.pdf
  (the link on Overture's page, https://dataforsyningen.dk/asset/PDF/rettigheder_vilkaar/Vilk%C3%A5r%20for%20brug%20af%20frie%20geografiske%20data.pdf, returned 404)
- Switzerland, swisstopo terms for free geodata: https://www.swisstopo.admin.ch/de/nutzungsbedingungen-kostenlose-geodaten-und-geodienste
- Mexico, INEGI Términos de Libre Uso: https://www.inegi.org.mx/contenidos/inegi/doc/terminos_info.pdf
- Serbia, data.gov.rs licence: https://data.gov.rs/sr/terms/
- Croatia, Open Licence (English text as published by the Croatian Bureau of Statistics; data.gov.hr/otvorena-dozvola did not render): https://web.dzs.hr/Hrv/about_us/Legals/Open%20Licence.pdf
- Iceland, Staðfangaskrá metadata record and re-use guidelines: https://gatt.lmi.is/geonetwork/srv/api/records/%7BA879D973-CA98-49D7-AA50-7BC35047E461%7D
- Czechia, ČÚZK conditions (page updated 2023-06-30): https://cuzk.gov.cz/Predpisy/Podminky-poskytovani-prostor-dat-a-sitovych-sluzeb/Podminky-poskytovani-prostorovych-dat-CUZK.aspx
- Spain, IGN licence conditions: http://www.ign.es/resources/licencia/Condiciones_licenciaUso_IGN.pdf
- Faroe Islands, Umhvørvisstovan terms: https://www.foroyakort.fo/um-foeroyakort/terms-and-conditions-in-english
- Greenland, Asiaq terms: https://www.asiaq.gl/wp-content/uploads/2026/04/DK_Vilkar_for_brug_af_Asiaqs_geodata.pdf
- Poland, INSPIRE code list value: https://inspire.ec.europa.eu/metadata-codelist/ConditionsApplyingToAccessAndUse/noConditionsApply
- Statistics Canada Open Licence (page modified 2025-07-10): https://www.statcan.gc.ca/en/reference/licence
- USDOT NAD disclaimer (direct fetch returned 403; read from the Internet Archive snapshot of
  2026-11-20, page "last updated" 2026-01-09): https://www.transportation.gov/mission/open/gis/national-address-database/national-address-database-nad-disclaimer
- NAD catalogue record: https://catalog.data.gov/dataset/national-address-database-nad-text-file
- MnGeo disclaimer: https://mn.gov/mngeo/gis-data-and-maps/disclaimer.jsp
- Muskegon County data use agreement: https://maps.muskegoncountygis.com/open_data/documents/MCGIS_Data_Download_Use_Agreement.pdf
- GeoNames about and terms: https://www.geonames.org/about.html, https://www.geonames.org/export/ and, for the postal codes, https://download.geonames.org/export/zip/readme.txt (read 2026-12-25)
- OS OpenData attribution: https://www.ordnancesurvey.co.uk/opendata
- OS Open Names documentation: https://docs.os.uk/os-downloads/products/addresses-and-names-portfolio/os-open-names
- OS Code-Point Open product and documentation: https://www.ordnancesurvey.co.uk/products/code-point-open, https://docs.os.uk/os-downloads/products/areas-and-zones-portfolio/code-point-open
- ONS geography licences: https://www.ons.gov.uk/methodology/geography/licences

OpenStreetMap:

- OSM copyright page: https://www.openstreetmap.org/copyright
- OSMF community guidelines index: https://osmfoundation.org/wiki/Licence/Community_Guidelines
- Geocoding guideline: https://osmfoundation.org/wiki/Licence/Community_Guidelines/Geocoding_-_Guideline
- Collective Database guideline: https://osmfoundation.org/wiki/Licence/Community_Guidelines/Collective_Database_Guideline_Guideline
- Regional Cuts guideline: https://osmfoundation.org/wiki/Licence/Community_Guidelines/Regional_Cuts_-_Guideline
- Horizontal Map Layers guideline: https://osmfoundation.org/wiki/Licence/Community_Guidelines/Horizontal_Map_Layers_-_Guideline
- Produced Work guideline: https://osmfoundation.org/wiki/Licence/Community_Guidelines/Produced_Work_-_Guideline
- Substantial guideline: https://osmfoundation.org/wiki/Licence/Community_Guidelines/Substantial_-_Guideline
- Trivial Transformations guideline: https://osmfoundation.org/wiki/Licence/Community_Guidelines/Trivial_Transformations_-_Guideline
- Attribution guidelines (adopted 2021-06-25): https://osmfoundation.org/wiki/Licence/Attribution_Guidelines

Liechtenstein and Greece (S25, S49; read 2026-12-22):

- Liechtenstein, ABI/OGD licence version 2 of 5 February 2021 (`AbiOGDLizenz.pdf` inside the official
  address download): https://service.geo.llv.li/download//getfile.php?theme=officialAdress
- Liechtenstein, open data portal terms: https://www.opendata.li/en/terms-of-use
- Greece, Hellenic Cadastre address dataset, licence CC BY 4.0:
  https://data.gov.gr/dataset/16068541-970c-4d1a-8047-b95fd4d261ba
- Greece, data.gov.gr terms of use: https://data.gov.gr/en/pages/terms-of-use

Bavaria (S53; read 2026-12-25):

- Terms of use of the state's open geodata, CC BY 4.0: https://www.geodaten.bayern.de/odd/m/3/html/nutzungsbedingungen.html
- The credit line the state asks for, also for modified data: https://www.geodaten.bayern.de/odd/m/3/html/faq.html
- House coordinates, sold per object:
  https://www.ldbv.bayern.de/produkte/liegenschaftsinformationen/hauskoordinaten.html

Street names in a second language (S50 to S52; read 2026-12-24):

- Brussels, UrbIS vector download service, licence in its capabilities:
  https://geoservices-vector.irisnet.be/geoserver/urbisvector/wfs?service=WFS&request=GetCapabilities
- Helsinki metropolitan area address catalogue, licence CC BY 4.0:
  https://hri.fi/data/en_GB/dataset/seudullinen-osoiteluettelo
- South Tyrol, official street register, licence CC0:
  https://data.civis.bz.it/dataset/stradario-ufficiale

Points of interest (S48; read 2026-12-07):

- Overture attribution and licensing (places): https://docs.overturemaps.org/attribution/
- Overture places guide: https://docs.overturemaps.org/guides/places/
- CDLA Permissive 2.0: https://cdla.dev/permissive-2-0/
- Foursquare OS Places NOTICE: https://opensource.foursquare.com/places-notice-txt/
- Apache License 2.0: https://www.apache.org/licenses/LICENSE-2.0

IP geolocation (S44 to S47; read 2026-12-01, IP2Location's terms re-read 2026-12-07):

- IP2Location LITE agreement, version 1.1 (`/data-license` redirects here): https://lite.ip2location.com/terms-of-use
- IP2Location LITE DB11: https://lite.ip2location.com/database/db11-ip-country-region-city-latitude-longitude-zipcode-timezone
- IP2Location ASN LITE: https://lite.ip2location.com/database/asn-ip-address-to-asn-mapping
- DB-IP Lite overview and licence: https://db-ip.com/db/lite.php
- CC BY-SA 4.0 legal code: https://creativecommons.org/licenses/by-sa/4.0/legalcode.en

Read on 2026-12-25 for S54 to S59 and S10:

- Colorado public addresses, feature service: https://www.arcgis.com/sharing/rest/content/items/5adef0b3cdce44c5925be0f6e2c0e3d7?f=json
- Colorado, the file OpenAddresses takes (a warranty disclaimer only): https://www.arcgis.com/sharing/rest/content/items/b6e244650e7c472ba53667f19ee01181?f=json
- Oregon address points: https://www.arcgis.com/sharing/rest/content/items/36a8e51b74cf4053ae2273f95006fc61?f=json
- GEOHub Terms of Use: https://geohub.oregon.gov/pages/terms-of-use
- Oakland County site addresses, with the agreement: https://www.arcgis.com/sharing/rest/content/items/32a0c4826b8f44bd9a33712320626ef3?f=json
- MARIS cadastral disclaimer: https://maris.mississippi.edu/HTML/DATA/data_Cadastral/DataDisclaimer_2026.pdf
- DeSoto County addresses (no licence stated): https://www.arcgis.com/sharing/rest/content/items/2715150d72044d0cbc9df442dd633dfa?f=json
- New York City Admin Code § 23-502, unofficial copy: https://nycadmincode.readthedocs.io/t23/c05/index.html
- Carson City addresses: https://www.arcgis.com/sharing/rest/content/items/9664c726767d4c16a86c919477c996c8?f=json
- Yukon addresses: https://www.arcgis.com/sharing/rest/content/items/eddc69448d7b423b935bbde02799984e?f=json
- Milwaukee (S60), both marked Creative Commons Attribution: https://data.milwaukee.gov/dataset/mai and
  https://data.milwaukee.gov/dataset/parcel-outlines
- Allegheny County (S61), both marked Creative Commons CCZero: https://data.wprdc.org/dataset/property-assessments and
  https://data.wprdc.org/dataset/parcel-centroids-in-allegheny-county-with-geographic-identifiers
- Alpharetta (S63): https://www.arcgis.com/sharing/rest/content/items/e5c127b5219e41189a1f26b1ca19bd66?f=json
- Johns Creek (S64): https://www.arcgis.com/sharing/rest/content/items/75f350634c2e489095a5dec5cb55b75d?f=json
- Sandy Springs (S65): https://www.arcgis.com/sharing/rest/content/items/956267ab13b145a9a3a8a893ab620d48?f=json
- DeKalb County (S66): https://www.arcgis.com/sharing/rest/content/items/4e2dcd52f44945ba8ee47bdd49a25391?f=json
- Athens-Clarke County (S67): https://www.arcgis.com/sharing/rest/content/items/63ac622f811944588fb87371542e2979?f=json
- Ottawa County (S68): https://www.arcgis.com/sharing/rest/content/items/efe5cb49d9a04486a2e4c202e7c0b8b7?f=json
- Region of Peel (S70): https://data.peelregion.ca/pages/license, its text at
  https://www.arcgis.com/sharing/rest/content/items/a03e28df41e5423abea4beb34d975961/data?f=json
- Norfolk County (S71): https://www.arcgis.com/sharing/rest/content/items/05c74eeabb454f54b9f50ca1b0dd5326?f=json
- City of Barrie, Ontario (S72): https://www.barrie.ca/Online%20Services/PublishingImages/OpenData_Images/COB_DataLicense.pdf
- City of Kingston, Ontario (S73): https://www.cityofkingston.ca/documents/10180/144997/CityofKingston_OpenDataLicense.pdf
- City of Kamloops, British Columbia (S74): https://www.arcgis.com/home/item.html?id=f5168877df57471bb71b0095b4f328a0
- City of Nanaimo, British Columbia (S75): https://www.nanaimo.ca/your-government/maps-data/open-data-catalogue/open-data-catalogue-licence
- City of Prince George, British Columbia (S76): https://pgmapinfo.princegeorge.ca/opendata/CityofPrinceGeorge_Open_Government_License_Open_Data.pdf
- City of Abbotsford, British Columbia (S77): https://opendata-abbotsford.hub.arcgis.com/pages/city-of-abbotsford-open-data-licence
- Region of Durham, Ontario (S78): https://www.durham.ca/regional-government/access-to-information/open-data/
- Nova Scotia (S79): https://support.novascotia.ca/services/open-data-portal-licence
- New Brunswick (S80): https://geonb.snb.ca/documents/license/geonb-odl_en.pdf
- Estonia's address system (S81), its record on the national open data portal with the licence of each part, read 2026-12-26:
  https://andmed.eesti.ee/datasets/eesti-aadressiandmete-susteemi-infosusteem
  and the file: https://geoportaal.maaruum.ee/est/ruumiandmed/aadressiandmed/aadressid-ja-posti-sihtnumbrid-p582.html
- Ireland's National Placenames Gazetteer (S82), the pages of its two datasets, read 2026-12-26:
  https://www.arcgis.com/home/item.html?id=b0693f23738d45c7a328a03821d6f845 (centres of population) and
  https://www.arcgis.com/home/item.html?id=f055352696d04eaaa2618518342c4ef5 (townlands)
- Northern Ireland's street gazetteer and settlement outlines (S84), the pages of both datasets, read 2026-12-27:
  https://admin.opendatani.gov.uk/dataset/osni-opendata-gazetteer-streetnames and
  https://admin.opendatani.gov.uk/dataset/settlement-development-limits-2015
- Sofia's address register (S88), read 2026-12-27: https://urbandata.sofia.bg/dataset/address_sofia-zip
  (licence `cc-by`; the description names geocoding as a use)
- Greek municipalities' address numbers (S89), read 2026-12-27: their records from data.gov.gr on
  data.europa.eu, each with the licence CC BY 4.0
- Mexico's directory of economic units (S87), read 2026-12-27: the licence in the metadata of each
  state's file, and https://www.inegi.org.mx/app/descarga/?ti=6
- Ireland's valuation list (S86), read 2026-12-29: https://data.gov.ie/dataset/valuation-office-api and
  https://tailte.ie/home/api/
- Food hygiene register (S85), read 2026-12-27: https://ratings.food.gov.uk/terms-and-conditions and
  https://ratings.food.gov.uk/open-data
- Wikidata (S69), "All structured data from the main, Property, Lexeme, and EntitySchema namespaces is available under the
  Creative Commons CC0 License": https://www.wikidata.org/wiki/Wikidata:Licensing

Could not be read (the rows that depend on them are blocked or marked): Yukon OGL
(https://open.yukon.ca/open-government-licence-yukon, 403), Kent
and Allegan County licences (403), NYC Open Data terms, EUR-Lex text of Regulation (EU) 2023/138.
Secondary sources used only for context: the LDBV open-data leaflet and netzpolitik.org's 2026
report on the Munich appeal ruling (Bavaria), and data.europa.eu's note on the high-value datasets
application date.
