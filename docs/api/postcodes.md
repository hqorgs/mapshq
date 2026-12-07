# Postcodes

`GET /v1/postcodes/{country}/{code}`

Looks up one postcode of a covered country (#156). The code may be written with or without its space or hyphen, in any
case, and with the country's usual prefix (`SW1A 2AA`, `sw1a2aa`, `L-1009`, `F-75001`). The answer is the postcode's
canonical form, its centre and extent, how many addresses it covers, the localities it spans and the region above it:

```json
{
  "postcode": {
    "id": "mhq:postcode:4180338771804532018:SW1A2AA",
    "code": "SW1A 2AA",
    "country_code": "gb",
    "level": "unit",
    "area": "SW1A",
    "center": { "lat": 51.5035, "lng": -0.1278 },
    "bbox": [-0.1279, 51.5034, -0.1277, 51.5036],
    "addresses": 3,
    "localities": ["London"],
    "hierarchy": [
      { "type": "locality", "name": "London" },
      { "type": "region", "name": "England" },
      { "type": "country", "code": "gb" }
    ],
    "source": "reg-gb"
  },
  "attribution": "© …"
}
```

- `level` is `unit` for a full unit postcode (a few dozen addresses at most) and `area` otherwise.
- `area` is the area the postcode belongs to: the outward code, FSA or four Dutch digits for a unit postcode, the
  postcode itself for an area.
- `localities` lists up to eight localities, most addresses first. A unit postcode has one.
- `bbox` is `[west, south, east, north]` of the postcode's addresses, not a boundary polygon.
- `id` is a public id (#58): `GET /v1/retrieve/{id}` answers it as a geocoding result, as it does for the postcode
  results suggest hands out.
- The response carries `X-MapsHQ-Release`, like the other geocoding endpoints.

## The addresses on a postcode

`GET /v1/postcodes/{country}/{code}?include=addresses[&limit=<n>][&offset=<n>]` adds the addresses on a full unit
postcode, in street and house-number order, a page at a time:

```json
{
  "postcode": { "code": "SW1A 2AA", "level": "unit", "…": "…" },
  "addresses": {
    "total": 4,
    "offset": 0,
    "limit": 25,
    "results": [
      { "id": "mhq:address:1:10", "text": "10 Downing Street, London SW1A 2AA", "center": { "lat": 51.5034, "lng": -0.1277 },
        "properties": { "type": "house", "house_number": "10", "street": "Downing Street", "postcode": "SW1A 2AA", "confidence": "rooftop", "accuracy": "rooftop" } }
    ]
  },
  "attribution": "© …"
}
```

- Each result is a geocoding result like suggest's, with an address id `GET /v1/retrieve/{id}` answers. A flat or
  suite on the postcode is a result of its own, with `properties.unit`.
- `limit` defaults to 25 and is at most the plan's page size: 25 on Free, 100 on Pro, 500 on Business (ADR 0005,
  `postcodeAddresses`). `offset` skips that many; `total` counts every page.
- Only a unit postcode has a list. `include=addresses` on an area, or for a country whose data keeps no lists, is
  `400 invalid_parameter` naming `include`; `limit` or `offset` without it is `400` naming them.
- The page costs one request, like the lookup without it.

## Coverage

What a country's data supports depends on its postcode system:

| Level | Countries | What is answered |
|---|---|---|
| Unit | United Kingdom (GB), Canada (CA), Netherlands (NL), Ireland (IE), Portugal (PT) | Full unit postcodes (`SW1A 2AA`, `K1A 0B1`, `1012 AB`, `D02 X285`, `1000-001`) from the Tier 2 address store, and their areas (`SW1A`, `K1A`, `1012`) from Tier 1 |
| Area | Every other covered country | The postcode, which names an area (`75008`, `10115`, `20500`) |

A US ZIP+4 (`20500-0003`) is answered as its ZIP (`20500`). A country with no postcode system answers `404 not_found`.

The numbers per country (areas, units, addresses with a valid postcode) are on the coverage page, from the `postcodes`
column of `country_coverage`. Codes that do not fit the country's format (a postcode from the wrong country, a typo
in the source data) are counted in the build report and never indexed.

## Errors

| Status | Code | When |
|---|---|---|
| 400 | `invalid_parameter` (`param: "country"`) | `country` is not the ISO code of a covered country |
| 400 | `invalid_parameter` (`param: "code"`) | `code` is not a postcode or postcode area of the country |
| 400 | `invalid_parameter` (`param: "include"`, `"limit"` or `"offset"`) | See the addresses on a postcode, above |
| 404 | `not_found` | The country has no postcode data, or the data has no such postcode |
| 503 | `unavailable` | A unit postcode (or its address list) was asked and the address store could not answer: retry after `Retry-After`. Never a false 404 |

## In suggest and retrieve

- A query that is a full unit postcode (`SW1A 2AA`) puts that postcode first among suggest's results, in the
  countries asked for (all of them when `countries` is not given).
- `types=postcode` makes suggest a postcode typeahead: `SW1A 2` finds the area `SW1A`, `750` finds `75001` to `75020`,
  exact matches first.
- Both kinds of id retrieve as a geocoding result with `properties.type = "postcode"`.

## Billing and limits

One `postcode_requests` per successful lookup, billed as `requests` (see `usage-metering.md`). The endpoint is under
the key's plan rate limit and is watched for enumeration like suggest (`abuse-detection.md`): a sweep through a
country's postcodes is flagged and slowed the same way.

## How it is built

`buddy maps:build --only postcodes` (`BuildPostcodesJob`, `app/Data/Postcodes.ts`) groups each conflated country's
addresses by postcode. Each area becomes a Tier 1 document of kind `postcode` (`postcodes-<shard>.jsonl.zst`, loaded
with the street documents); for unit countries, each full code becomes a row of the `postcode` table in
`addr-<cc>.sqlite`, merged by address count when two sources give the same code, and `postcode_street` records the
streets each code has addresses on, for the address list (docs/data/tier2-format.md).

Implementation: `app/Actions/Lookup/PostcodeAction.ts`, `app/Search/postcodes.ts`.
