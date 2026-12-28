# ADR 0006: Routing engine and where it runs

- Status: accepted in direction (decision by Chris, 2026-12-01). The measurements below were taken on
  2026-12-28 and confirm the 8 GB box. Renting it and the rebuild cadence are still Chris's to approve.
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
- **Serve on an 8 GB box.** A separate EC2 instance, `m7g.large` (Graviton, 2 vCPU, 8 GiB) with a
  250 GB gp3 data volume, never the search box. Valhalla memory-maps the tile tarball, so resident
  memory is the hot working set, not the whole graph. `r7g.medium` has the same memory for less, but
  one vCPU, and every measurement below was taken with two.
- **Installed with Pantry.** Valhalla comes from the Pantry registry, on the build machine and on the
  box, as every other program MapsHQ runs. No container.
- **Private only.** The routing box listens on a private address and is reached through MapsHQ
  actions, which apply keys, metering and limits. It is never exposed directly.
- **Licence.** Routing output is derived from OSM (ODbL); responses carry the OSM attribution,
  consistent with ADR on data licences (#10).

## Billing units (for ADR 0005)

Directions and map matching: per request. Matrix: per element (origins times destinations).
Isochrones: per contour. Priced when milestone 10 ships.

The units are listed with the others in [ADR 0005](0005-pricing.md#billing-units).

## Cost

On-demand Linux prices in us-east-1, from the AWS price list published 2026-12-24, over 730 hours a
month. Storage is gp3 at $0.08 per GB-month.

| Item | Price | Monthly |
|---|---|---|
| Serving, `m7g.large` (2 vCPU, 8 GiB) | $0.0816 an hour | $59.57 |
| Serving, `r7g.medium` (1 vCPU, 8 GiB) | $0.0536 an hour | $39.13 |
| Serving fallback, `r7g.large` (2 vCPU, 16 GiB) | $0.1071 an hour | $78.18 |
| Build machine, `r7g.4xlarge` (16 vCPU, 128 GiB) | $0.8568 an hour | only while it builds |
| Graph volume, 250 GB | $0.08 per GB-month | $20.00 |
| **Serving in all: `m7g.large` with 250 GB** | | **$79.57** |
| One build a month, 3 to 5 hours or less | $0.8568 an hour | $2.60 to $4.50 |

The volume holds two graphs, the one being served and the next one. A build is the time the runners
below needed with four cores, for all of North America and Europe. The build machine has sixteen, so
it should need less.

## Still to decide

- **Go or no-go.** The measurements support renting the box: about $80 a month, and up to $5 for each
  build. Nothing is rented until Chris says so.
- **Rebuild cadence.** Proposed: monthly, with the address index refresh (#42), and only after the
  new graph answers a set of known routes. Weekly, like the map tiles, is possible but costs four
  times the build hours. Not accepted yet.

## Measured (2026-12-28)

Valhalla 3.9.0 from the Pantry registry on GitHub's runners (4 cores of x86-64), with OpenStreetMap
extracts from Geofabrik. The server had a limit of 8 GiB of memory and two cores, and no swap.
[Runs](https://github.com/hqorgs/mapshq/actions/runs/52196721515): the first four regions,
[Poland](https://github.com/hqorgs/mapshq/actions/runs/52200058497),
[Spain and Germany](https://github.com/hqorgs/mapshq/actions/runs/52204639268).

| Region | Extract | Graph | Tiles built in | Route of about | p95 cold | p95 warm | Matrix 25x25, p95 | Isochrone 30 min, p95 |
|---|---|---|---|---|---|---|---|---|
| Denmark | 0.50 GB | 0.55 GB | 102 s | 333 km | 132 ms | 70 ms | 0.9 s | 0.4 s |
| Austria | 0.82 GB | 0.85 GB | 162 s | 572 km | 166 ms | 159 ms | 0.7 s | 0.6 s |
| Texas | 0.73 GB | 1.68 GB | 247 s | 533 km | 197 ms | 102 ms | 1.8 s | 1.7 s |
| California | 1.34 GB | 1.76 GB | 292 s | 530 km | 235 ms | 130 ms | 2.8 s | 1.9 s |
| Spain | 1.52 GB | 2.19 GB | 454 s | 587 km | 174 ms | 72 ms | 0.9 s | 0.4 s |
| Poland | 2.13 GB | 2.38 GB | 510 s | 525 km | 489 ms | 170 ms | 1.2 s | 0.8 s |
| Germany | 4.91 GB | 5.34 GB | 1,015 s | 532 km | 295 ms | 159 ms | 0.9 s | 0.8 s |

Cold is 40 routes right after the page cache was emptied, warm the next 300. The route between two
cities starts and ends at random points around them. For 45 of the 2,380 Valhalla returned no route.
They are not in the figures, and why was not looked into.

- **Passed.** The target was a p95 under 500 ms for a 500 km route, warm. Every region meets it, and
  every region meets it cold as well.
- **Memory.** At the end the server held at most 1.7 GB of its own and 2.7 GB of the graph.
- **Size for North America and Europe.** The extracts are 35.8 GB and 19.6 GB. A graph is 1.0 to 1.5
  times its extract in Europe and 1.3 to 2.3 times in the US. So Europe comes to 37 to 52 GB and North
  America to 26 to 45 GB, 63 to 97 GB together. Timezones and borders add under 1 GB.
- **Build time.** 200 to 340 seconds for each GB of extract, so 3 to 5 hours for both.

What this does not show: the whole graph is larger than the memory, so more of it is read from the
disk than in these runs. The cold column is the nearest to that, on a runner's disk and not on gp3.
Before the box takes traffic, the same measurement runs on it with the whole graph. If it misses the
target there, North America and Europe are served from separate 8 GiB boxes. Matrices and isochrones
have no target yet: they need one before they are sold with a latency promise.
