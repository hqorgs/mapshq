# ADR 0010: IP geolocation source

- Status: **accepted** 2026-12-07. Chris asked in #157 for "whatever provides the most whole local
  data set", served as a paid API; the [Decision](#decision) below is that, and supersedes the
  DB-IP-only recommendation this ADR first proposed (kept under [Options](#options) for the record).
- Issue: #157
- Researched: 2026-12-01; IP2Location's licence terms re-read 2026-12-07. Not legal advice;
  **Interpretation** marks my reading of a licence.

## Context

`GET /v1/ip/{address}` and `GET /v1/ip` return country, region, city where known, an approximate
coordinate and the source credit, and the same lookup can bias typeahead when no `proximity` is
sent. The issue requires that any stated accuracy comes from the source, not an invented figure,
and that the endpoint is not built until a source with compatible terms is recorded. The data is
converted into an internal range-lookup file that never leaves the server.

## Options

| Source | Fields | IPv6 | Update cadence | Licence | Serving lookups through a paid API | Accuracy the source publishes |
|---|---|---|---|---|---|---|
| **DB-IP IP to City Lite** | Continent, country, EU membership, state or province, city, approximate lat/lon | Not stated on the page; to confirm on first import | Monthly ("Lite downloads are updated monthly"); December 2026 release: 7,524,275 records, CSV 635.3 MB, MMDB 119.5 MB | **CC BY 4.0** | Allowed by CC BY 4.0 (no non-commercial or share-alike term). DB-IP asks for a credit, and "for web applications" a link back to DB-IP.com "on pages that display or use results" | An internal "accuracy index" of 77 for Lite against 96 for the commercial database; no per-record radius |
| IP2Location LITE DB11 | Country, region, city, lat/lon (capital's coordinates when the city is unknown), ZIP, UTC offset | Yes (separate IPv4 and IPv6 files; MMDB has both) | Release 1 December 2026, next 15 December 2026 (twice monthly) | **CC BY-SA 4.0** per the product page, plus IP2Location's LITE data licence page | The product page says "free for personal or commercial use". The LITE data licence page also says "You are not permitted to redistribute or resell this product." **Interpretation:** serving individual lookups is not redistributing the database file, but a paid API could be read as reselling; that needs written confirmation from IP2Location | Per-country "accuracy within 50 miles" table (for example 76.32% for the US), not stated to be for LITE, undated |
| MaxMind GeoLite City | Country, subdivisions, city, postcode, lat/lon **and an accuracy radius** ("from a few kilometers to 1000 kilometers") | Yes | Releases as published; old versions must be destroyed within 30 days of a new release (EULA §6.3) | GeoLite EULA (last updated February 12, 2026), which incorporates CC BY-SA 4.0 for copyrightable elements | The EULA grants a licence for "your own internal business purposes" (§3) and requires notice to and consent from MaxMind before disclosing the Services to a third party (§6.1). MaxMind's knowledge base says applications "available to users outside your company" are allowed with attribution, and a GeoLite Commercial License is needed only to drop attribution. MaxMind's own developer page says GeoLite City "is not recommended for commercial use cases". Requires a MaxMind account and licence key; 30 downloads a day | Per-record accuracy radius |
| IPinfo Lite | ASN, AS name and domain, country, continent. **No city** | Yes | Daily | **CC BY-SA 4.0** | "freely use and incorporate the data into commercial and non-commercial applications", attribution to IPinfo | None published on the page |
| Commercial editions (DB-IP, IP2Location, MaxMind GeoIP City, IPinfo) | Richer, more accurate | Yes | Weekly or more | Commercial licence | Per vendor; redistribution terms negotiated | Higher, per vendor |

Notes:

- The IP2Location option was suggested in a comment on #157 by an IP2Location employee who
  disclosed the affiliation. The facts above were checked at IP2Location's own pages; the
  comment's view that lookups through an API are not redistribution is the vendor's reading, not
  licence text.
- CC BY-SA 4.0 share-alike applies when Adapted Material is shared. **Interpretation:** an
  internal range-lookup file that never leaves our servers is not shared, and individual lookup
  results are not the database; still, BY-SA leaves more room for argument than BY.
- CC BY 4.0 § 2(a)(5)(B) forbids adding restrictions on recipients. The same open question as
  counsel question 3 in `docs/legal/data-licences.md` applies to any customer-terms limit on
  storing IP lookup results.

## Decision

**Merge IP2Location LITE and DB-IP Lite into one local database, IP2Location leading.**

| Layer | Leads | Fills | Licence rows |
|---|---|---|---|
| Location: country, region, city, postcode, approximate point | IP2Location LITE DB11 (CC BY-SA 4.0, twice monthly) | DB-IP IP to City Lite (CC BY 4.0, monthly) | S44, S45 |
| Network: AS number and name | IP2Location ASN LITE (CC BY-SA 4.0) | DB-IP IP to ASN Lite (CC BY 4.0, monthly) | S46, S47 |

Why this is the most whole data set:

- DB11 places more of the IPv4 space at a city than DB-IP Lite (3.689 against 3.585 billion
  addresses, December 2026), and carries postcodes, which DB-IP Lite does not.
- DB-IP fills what DB11 leaves out: a range DB11 has no city for takes DB-IP's answer when DB-IP has
  a city and does not contradict DB11's country. In the first build that added a city to 13.3
  million IPv4 addresses and 139,514 IPv6 ranges, and an AS to 5.0 million IPv4 addresses and 228
  IPv6 ranges.
- Each answer comes whole from one dataset (never a city from one and a postcode from the other)
  and names it in `sources`, with its licence and credit.

The licence question that made this ADR first prefer DB-IP alone is settled by IP2Location's own
terms: the LITE agreement (version 1.1) defines DB1, DB11, PX1, PX10 and ASN LITE as "CC BY-SA 4.0
Databases", excludes them from "LITE Databases", and says the agreement "governs all LITE Databases
except the CC BY-SA 4.0 Databases, which are governed exclusively by" CC BY-SA 4.0. Its §5(c)
"Competing Services" clause (no API or lookup service) restricts "LITE Databases" and so does not
reach DB11 or ASN LITE. CC BY-SA 4.0 allows commercial use.

**Interpretation, share-alike:** the merged database is Adapted Material of DB11 and is never
shared: it stays on our servers. Individual answers taken from DB11 are shared under CC BY-SA 4.0
with its credit and licence named in the response, so a customer may reuse them on the same terms.
If MapsHQ ever distributes the database (self-hosted, #199), it must go out under CC BY-SA 4.0.

### What is built

- `RefreshIpDatabaseJob` (daily) asks each source whether it has a new release without
  downloading (`.md5` files, DB-IP's monthly file names, IP2Location's 1st-and-15th calendar),
  then downloads, verifies the MD5, streams the CSVs out of their zip and gzip files, merges, and
  writes `ip-<release>.sqlite`. Before the pointer (`current.json`) moves it checks row minimums,
  a shrink of at most 20% against the database in service, and canary addresses (Google DNS over
  IPv4 and IPv6 → US, RIPE NCC → NL, APNIC → AU). A failed refresh leaves the database in service
  untouched. The API picks up a new pointer within 30 seconds, without a restart.
- `GET /v1/ip/{address}` and `GET /v1/ip` (the caller), on Pro and Business (`ipGeolocation`),
  metered as `ip_requests`; `proximity=ip` on suggest and search. Reserved addresses are refused
  before lookup. `docs/api/ip.md`.
- With an IP2Location account token (`MAPS_IP2LOCATION_TOKEN`) the IP2Location files come from
  the account download service, as IP2Location's README asks; without one, from its public LITE
  folder, which publishes an MD5 beside each file.

### Measured (`docs/benchmarks/ip.md`)

| | |
|---|---|
| Build from the six downloads | 40 s, peak RSS 589 MB |
| Database | 153 MB: 2.95M IPv4 and 3.25M IPv6 location ranges, 478k and 186k network ranges |
| Lookup (both layers), 200,000 addresses per family | IPv4 p50 23 µs, p95 31 µs; IPv6 p50 26 µs, p95 35 µs |
| Random public IPv4 addresses | 100.0% placed at a city, 95.2% with an AS |

No accuracy radius: neither source publishes one per record, so `accuracy_radius_km` is not in the
response, and `precision` says whether the answer is a city or only a country.

## Consequences

- Licence rows S44 to S47 in `docs/legal/data-licences.md`; the four datasets are listed in
  `GET /v1/attribution` once a database is installed, and every answer carries its credit.
- Privacy: a looked-up address is never stored. The request log keeps only the first two path
  segments, so `/v1/ip/{address}` is logged as `/v1/ip`.
- Recommended, not required: an IP2Location account for the token above (Chris to create).

## Sources

All read 2026-12-01 unless marked.

- DB-IP Lite overview and licence: https://db-ip.com/db/lite.php
- DB-IP IP to City Lite (fields, sizes, accuracy index): https://db-ip.com/db/download/ip-to-city-lite
- IP2Location LITE DB11: https://lite.ip2location.com/database/db11-ip-country-region-city-latitude-longitude-zipcode-timezone
- IP2Location LITE data licence (now served at https://lite.ip2location.com/terms-of-use, version 1.1, re-read 2026-12-07): https://lite.ip2location.com/data-license
- IP2Location data accuracy: https://www.ip2location.com/data-accuracy
- MaxMind GeoLite EULA (last updated February 12, 2026): https://www.maxmind.com/en/geolite2/eula
- MaxMind GeoLite developer page: https://dev.maxmind.com/geoip/geolite2-free-geolocation-data
- MaxMind knowledge base, selling or displaying GeoLite data:
  https://support.maxmind.com/knowledge-base/articles/sell-or-display-data-from-geolite-databases-and-web-services
- IPinfo Lite: https://ipinfo.io/lite
- CC BY 4.0 legal code: https://creativecommons.org/licenses/by/4.0/legalcode.en
- Comment on #157 (IP2Location, disclosed affiliation): https://github.com/hqorgs/mapshq/issues/157
