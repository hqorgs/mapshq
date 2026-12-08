# ADR 0010: IP geolocation source

- Status: **accepted** (2026-12-07). Implemented with DB-IP IP to City Lite (CC BY 4.0) as default source; `accuracy_radius_km` is emitted strictly when the source provides one (`null` for DB-IP Lite).
- Issue: #157
- Note on IP2Location LITE DB11: per the December 2026 release clarification in #157, the current ZIP ships CC BY-SA 4.0 + `README_LITE.TXT` without the legacy resell clause, keeping it viable as an alternative source behind the same range format if twice-monthly cadence is desired later.
- Researched: 2026-12-01. Every source in [Sources](#sources) was read on that date. Not legal advice;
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

## Recommendation

**DB-IP IP to City Lite (CC BY 4.0), refreshed monthly.**

- It is the only free city-level source under a plain attribution licence with no share-alike,
  no "internal use" grant, no "do not resell" clause and no account.
- Response: `country`, `region`, `city`, `location` (DB-IP's approximate coordinate) and
  `source`. **`accuracy_radius_km` is omitted** (or `null`), because DB-IP publishes no per-record
  accuracy; docs say city is approximate and cite DB-IP's own description of Lite as "reduced
  accuracy". Typeahead bias from IP uses country and region only, never the city point.
- Attribution: "IP Geolocation by DB-IP" linked to https://db-ip.com in `GET /v1/attribution`, in
  the `source` field of every IP response, and on the docs page. Because DB-IP asks for the link
  on pages that display or use results, #87's customer terms pass that on, as they already do for
  OSM and IGN.
- Runner-up: MaxMind GeoLite City, if Chris wants a source-stated accuracy radius. It needs a
  MaxMind account, the 30-day destruction rule in the refresh job and a written confirmation from
  MaxMind that a paid public API is within the EULA, given §3 and §6.1.

## Consequences

- `DataSource` row: DB-IP Lite, `CC-BY-4.0`, credit line above, `approved with conditions`, added
  to `docs/legal/data-licences.md` as a new row when accepted.
- `RefreshIpDatabaseJob` downloads the monthly MMDB or CSV, verifies it, converts it to the range
  artifact and swaps it in atomically; a failed refresh keeps the previous file (acceptance
  criterion).
- Privacy: looked-up addresses follow the request-log policy and IP truncation already in the
  privacy work; the privacy page says lookups are not stored.
- Private and reserved ranges are rejected before lookup.

## Open questions for Chris

1. Accept no accuracy radius in v1 (DB-IP), or take GeoLite for its radius and its terms?
2. Should MapsHQ ask IP2Location in writing whether a paid lookup API counts as "resell", to keep
   it as an alternative with twice-monthly updates?

## Sources

All read 2026-12-01.

- DB-IP Lite overview and licence: https://db-ip.com/db/lite.php
- DB-IP IP to City Lite (fields, sizes, accuracy index): https://db-ip.com/db/download/ip-to-city-lite
- IP2Location LITE DB11: https://lite.ip2location.com/database/db11-ip-country-region-city-latitude-longitude-zipcode-timezone
- IP2Location LITE data licence: https://lite.ip2location.com/data-license
- IP2Location data accuracy: https://www.ip2location.com/data-accuracy
- MaxMind GeoLite EULA (last updated February 12, 2026): https://www.maxmind.com/en/geolite2/eula
- MaxMind GeoLite developer page: https://dev.maxmind.com/geoip/geolite2-free-geolocation-data
- MaxMind knowledge base, selling or displaying GeoLite data:
  https://support.maxmind.com/knowledge-base/articles/sell-or-display-data-from-geolite-databases-and-web-services
- IPinfo Lite: https://ipinfo.io/lite
- CC BY 4.0 legal code: https://creativecommons.org/licenses/by/4.0/legalcode.en
- Comment on #157 (IP2Location, disclosed affiliation): https://github.com/hqorgs/mapshq/issues/157
