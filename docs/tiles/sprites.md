# Hosted map icon sprite sheets (#164)

MapsHQ hosts 1x and 2x map icon sprite sheets (plus SDF recolourable variants) at:

```text
https://api.mapshq.org/v1/sprites/v1/sprite.json
https://api.mapshq.org/v1/sprites/v1/sprite.png
https://api.mapshq.org/v1/sprites/v1/sprite@2x.json
https://api.mapshq.org/v1/sprites/v1/sprite@2x.png
```

Both string `sprite` URLs and style-spec array `sprite: [{ id: "mapshq", url: "..." }, ...]` are supported and validated by `validateStyleDocument`.

## Icon set & licence

Source icons live in `resources/map-icons/*.svg`, authored specifically for MapsHQ under **CC0 1.0 Public Domain** (zero attribution burden on customers).

## Naming compatibility table

| MapsHQ sprite name | SDF variant | OpenMapTiles / OSM Bright | Mapbox Maki |
|---|---|---|---|
| `marker` | `marker-sdf` | `marker` | `marker-15` |
| `cafe` | `cafe-sdf` | `cafe` | `cafe-15` |
| `restaurant` | `restaurant-sdf` | `restaurant` | `restaurant-15` |
| `pharmacy` | `pharmacy-sdf` | `pharmacy` | `pharmacy-15` |
| `hospital` | `hospital-sdf` | `hospital` | `hospital-15` |
| `grocery` | `grocery-sdf` | `grocery` | `grocery-15` |
| `fuel` | `fuel-sdf` | `fuel` | `fuel-15` |
| `hotel` | `hotel-sdf` | `lodging` | `lodging-15` |
| `bank` | `bank-sdf` | `bank` | `bank-15` |
| `parking` | `parking-sdf` | `parking` | `parking-15` |
| `rail` | `rail-sdf` | `rail` | `rail-15` |
| `airport` | `airport-sdf` | `airport` | `airport-15` |
| `park` | `park-sdf` | `park` | `park-15` |
| `bakery` | `bakery-sdf` | `bakery` | `bakery-15` |
| `bar` | `bar-sdf` | `bar` | `bar-15` |
| `museum` | `museum-sdf` | `museum` | `museum-15` |
| `library` | `library-sdf` | `library` | `library-15` |
| `post` | `post-sdf` | `post` | `post-15` |

## Building

```bash
./buddy maps:sprites:build
```
