# Coverage

The public coverage report (#128): per country, how good the live data is, where it comes from and
under which licence. The coverage page (`/coverage`, `/coverage/<cc>`) and these endpoints read one
report, so they cannot disagree. Nothing in it is edited by hand: it is generated from the live
release's `CountryCoverage` rows, the `DataSource` credits and the country matrix of ADR 0003
(`database/data/coverage-matrix.json`). A release swap shows on the next request, without a deploy.

All four endpoints are public (no key), open to any origin, cacheable for five minutes, and carry an
`ETag` (answered with 304 on `If-None-Match`) and `X-MapsHQ-Release`. Each is limited to 60 requests
a minute per IP.

| Endpoint | Answer |
|---|---|
| `GET /api/coverage.json` | The report: every country with its level, counts, sources and known gaps |
| `GET /api/coverage.schema.json` | The JSON Schema (2020-12) the report validates against |
| `GET /api/coverage/{country}` | `{ release, refreshedAt, country, examples }` for one ISO alpha-2 code; 404 for a country the report does not list |
| `GET /api/coverage.geojson` | The coverage map: one country outline per reported country, with `code`, `name` and `level`; 404 when the release was built without outlines |

## The report

```json
{
  "$schema": "/api/coverage.schema.json",
  "version": 1,
  "release": "2026-11-18.0",
  "refreshedAt": "2026-11-20T08:30:00.000Z",
  "attribution": "Base Adresse Nationale (adresse.data.gouv.fr), Licence Ouverte 2.0; …",
  "countries": [
    {
      "code": "FR", "name": "France", "group": "europe-overture",
      "level": "rooftop", "expectedLevel": "rooftop",
      "addressPoints": 26000000, "streets": 1200000, "places": 36000, "postcodes": 6000,
      "sources": [{ "slug": "overture-fr", "name": "Base Adresse Nationale", "tier": "address", "license": "etalab-2.0", "licenseUrl": "https://…", "credit": "…" }],
      "knownGaps": [],
      "regions": [],
      "regionCoverage": [],
      "updatedAt": "2026-11-20T08:30:00.000Z"
    }
  ],
  "reportProblem": { "url": "mailto:support@mapshq.org?subject=Coverage%20problem" }
}
```

- `level` is what the data reaches: `rooftop` (address points, most on the building or its entrance),
  `interpolated` (address points, most placed along an address range or on a parcel), `street` (streets,
  no address points), `postcode` (postcodes, no streets), `place` (cities, towns and villages only), or
  `not_covered`. The build decides it from its counts (`app/Coverage/level.ts`).
- **A country is `not_covered`, with zero counts, when the live release has no rows for it, or when
  its only sources are ones the licence review blocked** (docs/legal/data-licences.md). The page says
  which, in `knownGaps`, instead of hiding the distinction.
- `knownGaps` holds the matrix's gaps for the country, what it says of a source (`sourceGaps`) once the
  live release has that source (#395), plus a note for blocked sources, for sources
  the live release does not have yet, and for a launch country the release has no data for.
- `expectedLevel` is the level ADR 0003 plans once every source is in, and `level` is never above it; `regions` lists parts of a
  country recorded separately (the German Länder), each with its own `expectedLevel` and the `level`
  the live release reaches: `place` until it has one of the region's sources.
- `regionCoverage` gives, for the United States and Germany, each state's or Land's addresses against
  its homes (`{ code, name, addresses, homes, ratio }`), lowest first. Homes are housing units
  (US Census) or households (Destatis). An apartment
  building can be one address, so dense cities read low without gaps. It is empty for other countries.
  `streets` and `streetsWithoutAddresses` count the named streets there and those no address names, and
  `level` is `street` where those are the majority: a search finds the street, and in the United States
  places a house number between the ends of its block. Releases built before these were counted omit them.
- `attribution` is exactly the line `GET /v1/attribution?format=text` gives for the release.
- Countries are sorted by English name. A country outside the launch matrix that a build produced
  appears with `group: "other"`.

## Example queries

`GET /api/coverage/{country}` adds `examples`: up to five golden queries (`tests/golden`, #59) that
the live release answers with the expected result first, as `{ q, result }`. They are run through
the search pipeline once per release, as typed, without a proximity point or country filter, so
the page never offers a query that does not work today.

## The map

Country outlines come from Natural Earth's 1:50m admin-0 countries (public domain, licence row S40).
`buddy maps:sample` writes them into the release directory as `countries.geojson`, rounded to
0.01°; they are drawn only, never joined to the search index. Without the file the page shows the
table alone.

Implementation: `app/Coverage/report.ts`, `app/Coverage/examples.ts`, `app/Coverage/http.ts`,
`app/Actions/Coverage/*`, `app/Data/CountryShapes.ts`, `resources/views/coverage/`.
Tests: `tests/feature/coverage-page.test.ts`, `tests/unit/coverage/`.
