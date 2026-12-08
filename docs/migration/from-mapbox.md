# Migrating from Mapbox Search Box to MapsHQ (`#190`)

Point your existing Mapbox Search Box client's base URL to `https://api.mapshq.org/compat/mapbox`
and replace `access_token` with your MapsHQ API key.

## Supported Endpoints

- `GET /compat/mapbox/search/searchbox/v1/suggest`
- `GET /compat/mapbox/search/searchbox/v1/retrieve/{id}`
- `GET /compat/mapbox/search/searchbox/v1/forward`
- `GET /compat/mapbox/search/searchbox/v1/reverse`

## Compatibility Table

| Parameter / Field | Status | Notes |
|---|---|---|
| `q` | Supported | Mapped directly to MapsHQ `q` |
| `access_token` | Supported | Mapped to MapsHQ API key |
| `session_token` | Supported | Suggest + retrieve sharing a `session_token` bill as **1 session** |
| `proximity` | Supported | Converted from `lng,lat` to MapsHQ `lat,lng` |
| `bbox` | Supported | Mapped directly (`west,south,east,north`) |
| `country` | Supported | Mapped to MapsHQ `countries` |
| `language` | Supported | Mapped directly |
| `limit` | Supported | 1–10 results |
| `types` | Approximated | `address`, `street`, `postcode`, `place`, `poi` |
| `poi_category` | Supported | Mapped to MapsHQ `categories` |
| `eta_type`, `navigation_profile`, `origin` | Unsupported | Ignored; ETA fields are never fabricated |
| Mapbox Geocoding v5/v6 endpoints | Unsupported | Use native `/v1/search` and `/v1/reverse` |
