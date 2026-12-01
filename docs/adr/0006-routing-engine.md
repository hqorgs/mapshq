# ADR 0006: Routing engine and where it runs

- Status: accepted in direction (decision by Chris, 2026-12-01). The footprint measurement below is
  still to be taken; it confirms or changes the instance size, not the design.
- Issue: #172

## Decision

- **Engine: Valhalla.** It covers every planned routing product in one engine: driving, walking and
  cycling profiles, time and distance matrices (#174), isochrones (#175), map matching (#176),
  optimization via its matrix (#177) and elevation (#178). OSRM is faster per route but has no
  isochrones or elevation and needs a separate process per profile. ts-maps already ships a
  Valhalla provider for directions, matrix, isochrones and elevation, and stacksjs/wildloop already
  routes through a Valhalla server.
- **Build on a temporary machine.** Routing tiles for North America and Europe are built from the
  OSM extracts on a rented, self-terminating EC2 machine (stacksjs/ts-cloud#262, C13), the same
  pattern as the weekly map-tile build. The artifact is a tile tarball plus admin and timezone
  databases, uploaded to S3 under a versioned prefix. The build machine is removed when the job ends.
- **Serve on an 8 GB box.** A separate EC2 instance with 8 GiB RAM (Graviton, `m7g.large` or
  `r7g.medium`), never the search box. Valhalla memory-maps the tile tarball, so resident memory
  is the hot working set, not the whole graph; the graph lives on a gp3 data volume.
- **Private only.** The routing box listens on a private address and is reached through MapsHQ
  actions, which apply keys, metering and limits. It is never exposed directly.
- **Licence.** Routing output is derived from OSM (ODbL); responses carry the OSM attribution,
  consistent with ADR on data licences (#10).

## Billing units (for ADR 0005)

Directions and map matching: per request. Matrix: per element (origins times destinations).
Isochrones: per contour. Priced when milestone 10 ships.

## To measure before the box is declared

- Tile tarball size and build time for NA + EU on the build machine.
- Resident memory and p95 latency for a 500 km route, a 25x25 matrix and a 30-minute isochrone on
  an 8 GiB instance with a cold and a warm page cache. Pass: p95 under 500 ms for the 500 km route
  warm. If 8 GiB fails, the fallback is to serve North America and Europe from separate 8 GiB boxes.
