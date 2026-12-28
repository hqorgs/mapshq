# Architecture decision records

| ADR | Decision | Issue |
|---|---|---|
| 0001 | Two-tier search: streets and places in Typesense, house numbers in on-disk SQLite; 16 GiB recommended, 8 GiB pending B2/B5 | #3 |
| 0002 | Availability on a single box: replacement instance for planned events, degraded mode for unplanned restarts | #9 |
| 0003 | Data sources and per-country coverage matrix: Overture source by source, a separate OSM gap layer, GeoNames for places | #11 |
| 0004 | API v1: endpoints, result shape, keys, sessions, errors, versioning | #12 |
| 0005 | Plans, pricing and billing units | #13 |
| 0006 | Routing engine (zig-routing), its graph built on a temporary machine and served from an 8 GB box | #172 |
| 0007 | Terrain (proposed): Copernicus GLO-30, Terrarium PNG, one PMTiles archive in the existing R2 bucket behind the tiles Worker | #166 |
| 0008 | Satellite imagery (proposed): none at launch; then EOxCloudless z0-13 if licensable, NAIP and national orthophotos at high zooms | #167 |
| 0009 | Traffic (proposed): no traffic at launch, revisit with a licensed feed or customer probe data | #179 |
| 0010 | IP geolocation (accepted): IP2Location LITE DB11 and ASN LITE (CC BY-SA 4.0) merged with DB-IP Lite (CC BY 4.0) into one local database; no accuracy radius | #157 |
| 0011 | Edge caching of suggest and search (accepted): a Cloudflare Worker answers repeats from the edge cache after checking the key against a published key store, and replays each answer to the origin, which limits and bills it | #62 |
