# IP geolocation

`GET /v1/ip/{address}` and `GET /v1/ip`

Where an IPv4 or IPv6 address is, and the network that announces it. `GET /v1/ip` answers for the
address the request came from: from a browser with a publishable key, that is the visitor; from
your server with a secret key, it is your server.

Available on **Pro and Business** (the `ipGeolocation` plan feature). Keys need the `geocode`
scope.

```json
{
  "ip": "8.8.8.8",
  "version": 4,
  "country": { "code": "US", "name": "United States" },
  "region": "California",
  "city": "Mountain View",
  "postcode": "94043",
  "location": { "lat": 37.38605, "lng": -122.08385 },
  "precision": "city",
  "timezone": "America/Los_Angeles",
  "asn": { "number": 15169, "name": "Google LLC" },
  "sources": [
    { "dataset": "ip2location-lite-db11", "layer": "location", "license": "CC-BY-SA-4.0" },
    { "dataset": "ip2location-lite-asn", "layer": "network", "license": "CC-BY-SA-4.0" }
  ],
  "attribution": "MapsHQ uses the IP2Location LITE database for IP geolocation. https://www.ip2location.com; MapsHQ uses the IP2Location ASN LITE database for autonomous system lookup. https://www.ip2location.com",
  "release": "202612-20261201"
}
```

- **`address`** is an IPv4 address in dotted decimal or an IPv6 address in any RFC 4291 form,
  optionally in brackets (`[2001:db8::1]`). Leading zeros in IPv4 parts, zone ids (`%eth0`) and
  anything else are refused with `invalid_parameter` naming `address`.
- **IPv6 carrying IPv4.** An IPv4-mapped (`::ffff:8.8.8.8`), NAT64 (`64:ff9b::/96`) or 6to4
  (`2002::/16`) address is located as the IPv4 address inside it, which `located_as` names.
- **`precision`** is `city` when the data places the address in a city, `country` when it knows
  only the country (then `location` is the country's capital, as the source gives it, and
  `region`, `city`, `postcode` and `timezone` are null), or `null` when only the network is known.
- **`location`** is the source's approximate point for the city, not the address's position.
  Neither source publishes an accuracy figure per record, so there is no accuracy radius. Treat a
  city as likely, not certain: mobile networks, VPNs and corporate proxies are often placed where
  the operator registered them.
- **`timezone`** is the IANA zone at `location` from the timezone index (`/v1/timezone`), for
  city-precision answers only; ask `/v1/timezone` for the offset.
- **`asn`** is the autonomous system announcing the range, or `null`.
- **`sources`** names the dataset each layer was read from, with its licence. Each layer comes
  whole from one dataset.
- **Reserved addresses** (private, loopback, link-local, carrier-grade NAT, documentation,
  benchmarking, multicast, anything outside the IPv6 global unicast block `2000::/3`) are refused
  with `422 reserved_address` and the reason, and cost nothing.
- `404 not_found` means the address is public but neither dataset has anything for it.
  `503 unavailable` (`Retry-After`) means no IP database is installed yet.
- `403 plan_not_entitled` (with `upgrade_url`) means the team's plan does not include IP geolocation.
  It is refused before metering, so it costs nothing.
- Billed as one request (`ip_requests`, see `usage-metering.md`) per successful answer.
- `X-MapsHQ-IP-Release` names the database release that answered. An answer for an explicit
  address may be cached privately for a day (`Cache-Control: private, max-age=86400`); `GET /v1/ip`
  is `no-store`, because the caller's address can change at any time.

## Biasing typeahead by IP

`proximity=ip` on `/v1/suggest` and `/v1/search` ranks results near the city the request's address
is in, on every plan and at no extra cost. When the address cannot be placed in a city (no data,
only a country, a reserved address), the request runs as if no proximity were sent, and the
`CF-IPCountry` country bias applies as usual. Send it from the browser with a publishable key;
from a server, the bias would be towards the server.

## Where the data comes from

One database merged from four free datasets (ADR 0010), refreshed when any of them publishes:

| Layer | Leads | Fills ranges the lead leaves without a city (or without an AS) | Licence rows |
|---|---|---|---|
| Location | IP2Location LITE DB11, twice monthly (1st and 15th) | DB-IP IP to City Lite, monthly, when it agrees on the country | S44, S45 |
| Network | IP2Location ASN LITE | DB-IP IP to ASN Lite, monthly | S46, S47 |

IP2Location's LITE databases are licensed under CC BY-SA 4.0 and DB-IP's under CC BY 4.0
(`docs/legal/data-licences.md`). Every answer carries the credit of the datasets it was read from
in `attribution`; show it where you show the result. Answers read from an IP2Location dataset are
shared under CC BY-SA 4.0: you may store and reuse them on the same terms. `/v1/attribution` lists
all four under `datasets`.

`RefreshIpDatabaseJob` runs daily (04:30 UTC). It asks each source whether a new release is out
without downloading (`.md5` files and DB-IP's monthly file names), and when one is, downloads the
six files, checks each MD5, merges them into `ip-<release>.sqlite` in `config.mapshq.ip.dir`, and
checks the result: row minimums per table, a shrink of at most 20% against the database in
service, and canary addresses that must land in their known countries. Only then does it move the
pointer (`current.json`); the API opens the new file within 30 seconds, without a restart, and the
previous database is kept as a fallback. A failed refresh changes nothing. `buddy maps:ip
[--force] [--offline]` runs it by hand.

Set `MAPS_IP2LOCATION_TOKEN` to an IP2Location account download token to fetch IP2Location's files
through the account download service, as IP2Location asks; without it, the job reads IP2Location's
public LITE folder.

## Privacy

A looked-up address is used to answer the request and is never stored. The request log keeps only
the first two path segments, so `/v1/ip/{address}` is logged as `/v1/ip` (see
`docs/privacy/`). Metering counts the request, not the address.

## Performance

The database is a 153 MB read-only SQLite file read through the page cache. A lookup of both
layers takes a p95 of 31 µs for IPv4 and 35 µs for IPv6 (`docs/benchmarks/ip.md`, `buddy bench:ip`).
