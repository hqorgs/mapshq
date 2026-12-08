# IP geolocation (`GET /v1/ip`, `GET /v1/ip/{address}`)

Returns approximate country, region, city and coordinate for a public IPv4 or IPv6 address, backed by DB-IP IP to City Lite (CC BY 4.0, ADR 0010).

## Endpoints

- `GET /v1/ip` — geolocates the caller's IP address (from `CF-Connecting-IP`, `X-Forwarded-For`, or `X-Real-IP`).
- `GET /v1/ip/{address}` — geolocates the given public IPv4 or IPv6 address.

Both require an API key with the `geocode` scope.

## Response

```json
{
  "ip": "8.8.8.8",
  "country": "US",
  "region": "California",
  "city": "Mountain View",
  "location": { "lat": 37.386051, "lng": -122.083851 },
  "accuracy_radius_km": null,
  "source": "db-ip-lite",
  "attribution": "IP Geolocation by DB-IP (https://db-ip.com), CC BY 4.0"
}
```

- `accuracy_radius_km` is populated only when the active source dataset states a per-record radius; for DB-IP Lite it is `null` (MapsHQ never invents an accuracy figure).
- Private, loopback, link-local, CGNAT, multicast, documentation and reserved IPv4/IPv6 ranges return `400 invalid_parameter`.
- When `/v1/suggest` receives neither `proximity` nor `CF-IPCountry` and `config.mapshq.ip.biasSuggest` is enabled, MapsHQ uses the country code from this lookup to bias typeahead results (country only, never the city point).

## Privacy & attribution

- Looked-up IP addresses are never stored beyond the standard truncated request-log policy.
- Applications displaying or using results must include the DB-IP attribution link (`https://db-ip.com`).
