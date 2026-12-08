# Migrating from Google Places Autocomplete to MapsHQ (`#191`)

Point your server-side Google Places client's base URL to `https://api.mapshq.org/compat/google`
and pass your MapsHQ key as `key`.

## Supported Endpoints

- `GET /compat/google/maps/api/place/autocomplete/json`
- `GET /compat/google/maps/api/place/details/json`

## Compatibility Table

| Parameter / Field | Status | Notes |
|---|---|---|
| `input` | Supported | Mapped to MapsHQ `q` |
| `key` | Supported | Mapped to MapsHQ API key |
| `sessiontoken` | Supported | Autocomplete predictions + Place Details bill as **1 session** |
| `components=country:XX` | Supported | Pipe-separated `country:` codes mapped to MapsHQ `countries` |
| `location` & `radius` | Approximated | Mapped to MapsHQ `proximity` bias |
| `language` | Supported | Mapped directly |
| `place_id` | Supported | Backed by MapsHQ stable feature IDs (`mhq:...`) |
| `formatted_address`, `address_components`, `geometry.location` | Supported | Complete for rooftop addresses in every launch country |
| `photos`, `reviews`, `opening_hours`, `rating`, `price_level` | Unsupported | Absent; never fabricated |
