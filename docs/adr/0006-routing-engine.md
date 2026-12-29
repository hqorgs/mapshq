# ADR 0006: Routing engine and where it runs

- Status: accepted in direction (decisions by Chris: hosting on 2026-12-01, zig-routing in place of
  Valhalla on 2026-12-28). The measurements below were taken on 2026-12-28. Renting the box and the
  rebuild cadence are still Chris's to approve.
- Issue: #172

## Decision

- **Engine: [zig-routing](https://github.com/zig-utils/zig-routing).** Our own port of Valhalla 3.9.3
  in Zig. It answers the same HTTP requests in the same form, so the MapsHQ client and the Valhalla
  provider in ts-maps work with it as they are. One engine covers every planned routing product:
  driving, walking and cycling profiles, time and distance matrices (#174), isochrones (#175), map
  matching (#176), optimization via its matrix (#177) and elevation (#178).
- **Why not Valhalla.** In Germany routes and matrices take about half of the time or less once the
  server is warm, its own memory is a quarter of Valhalla's, and what MapsHQ misses can be added at
  the source. The price is a larger graph, a longer build, slower first requests after a start, and
  an engine that nobody has run in production yet. Because the API is the same, Valhalla stays the
  way back.
- **Why not OSRM.** It is fast per route but has no isochrones or elevation and needs a separate
  process per profile.
- **Build on a temporary machine.** The routing graph for North America and Europe is built from
  the OSM extracts on a rented, self-terminating EC2 machine (stacksjs/ts-cloud#262, C13), the same
  pattern as the weekly map-tile build. The artifact is one graph bundle with the files that speed up
  each travel mode (`zr metrics build`), uploaded to S3 under a versioned prefix. The box does not
  have the memory to make those files for a graph of this size. The build machine is removed when
  the job ends.
- **Serve on an 8 GB box.** A separate EC2 instance, `m7g.large` (Graviton, 2 vCPU, 8 GiB) with a
  400 GB gp3 data volume, never the search box. The engine memory-maps the graph, so resident
  memory is the hot working set, not the whole graph. `r7g.medium` has the same memory for less, but
  one vCPU, and every measurement below was taken with two.
- **Installed with Pantry**, on the build machine and on the box, as every other program MapsHQ runs.
  No container. zig-routing needs its first release and a Pantry package for that.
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
| Graph volume, 400 GB | $0.08 per GB-month | $32.00 |
| **Serving in all: `m7g.large` with 400 GB** | | **$91.57** |
| One build a month, 10 to 25 hours (estimate) | $0.8568 an hour | $9 to $21 |

The volume holds two graphs with their files, the one being served and the next one. The hours of a
build come from the time per gigabyte that the runners below needed with four cores. The build machine has sixteen,
but larger regions took longer per gigabyte, so only a real build settles this.

## Still to decide

- **Go or no-go.** The measurements support renting the box: about $92 a month, and an estimated
  $9 to $21 for each build. Nothing is rented until Chris says so.
- **Rebuild cadence.** Proposed: monthly, with the address index refresh (#42), and only after the
  new graph answers a set of known routes. Weekly, like the map tiles, is possible but costs four
  times the build hours. Not accepted yet.

## Measured (2026-12-28)

Both engines ran on GitHub's runners (4 cores of x86-64) with OpenStreetMap extracts from Geofabrik.
The server had a limit of 8 GiB of memory and two cores, and no swap. Cold is 40 routes right after
the page cache was emptied, warm the next ones. The box is ARM and was not measured.

### zig-routing

The development version of that day, with one graph for all three profiles:
[Germany](https://github.com/zig-utils/zig-routing/actions/runs/52390127119) and
[California](https://github.com/zig-utils/zig-routing/actions/runs/52340879895), a few hours older.
p95 in milliseconds, with Valhalla's figure for the same region after the slash. As with Valhalla, every
place could be matched to any street within 2 km.

| Region | Extract | Graph | Built in | Route cold | Route warm | Matrix 25x25 | Isochrone 30 min |
|---|---|---|---|---|---|---|---|
| California | 1.34 GB | 2.8 GB / 1.76 GB | 908 s / 292 s | 472 / 235 | 237 / 130 | 570 / 2,800 | 768 / 1,900 |
| Germany | 4.91 GB | 8.9 GB / 5.34 GB | 8,120 s / 1,015 s | 495 / 295 | 72 / 159 | 301 / 900 | 1,008 / 800 |

In California the server was still making its files while it answered, on the same two cores, so its
routes are slower there than they would be otherwise. In Germany the files were made before.

MapsHQ sends no such radius, so a place is matched to the street next to it. After the requests above:

| Region | Route | Matrix 25x25 | 50x50, car | 50x50, foot | 200x200, car | Isochrone 30 min |
|---|---|---|---|---|---|---|
| California | 44 | 44 | 95 | 127 | 380 | 610 |
| Germany | 55 | 152 | 284 | 220 | 1,481 | 479 |
| Germany, 3 GB of memory | 319 | 235 | 346 | 258 | 1,740 | 1,918 |

- **Passed.** The target was a p95 under 500 ms for a 500 km route, warm. Both regions meet it, and
  with an empty page cache as well, if only just.
- **Slower than Valhalla** are the first routes after a start, as more is read from the disk, and
  isochrones in Germany with the radius of 2 km.
- **No answer.** 4 of 296 routes found no way in Germany.
- **Large matrices.** MapsHQ sells at most 2,500 pairs per request, which is 50x50. By itself the
  engine fills 1000x1000 by car across Germany in 3.9 s
  (https://github.com/zig-utils/zig-routing/issues/302).
- **Memory.** At the end the server held 0.44 GB of its own. The rest is files that the kernel keeps
  in memory while there is room. Until that day it was 3.4 GB for three travel modes, which would not
  have fitted for a larger graph (https://github.com/zig-utils/zig-routing/issues/303).
- **Less memory than data.** The last row has 3 GB for 13 GB of graph and files. On the box it would
  be 8 GB for up to 167 GB, so the share is much smaller again. A request reads only what lies along
  its way, but how much that costs on gp3 is not measured.
- **Size for North America and Europe.** The extracts are 19.6 GB and 35.8 GB. A graph is 1.8 to 2.1
  times its extract, and the files for three travel modes are 0.93 times the extract in Germany.
  That is 100 to 116 GB and about 51 GB. Further options, such as avoiding tolls, get files too, up to
  a limit of 64 GB. Two of each need up to 360 GB.
- **Build time.** 680 to 1,650 seconds for each GB of extract, more for a larger region, so 10 to
  25 hours on four cores or longer. The files for Germany took 172 s on two cores. How much
  sixteen cores save, and how much memory the whole graph needs while it is built, is not measured.
- **Merged since.** The tables that fill matrices and isochrones
  ([design](https://github.com/zig-utils/zig-routing/blob/main/docs/design/matrix-cells.md)) are part
  of zig-routing's main branch as of 2026-12-29
  (https://github.com/zig-utils/zig-routing/pull/326). It has no release yet, and the box needs one.

### Valhalla, for comparison

Valhalla 3.9.0 from the Pantry registry.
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

The route between two cities starts and ends at random points around them. For 45 of the 2,380
Valhalla returned no route. They are not in the figures, and why was not looked into.

- **Memory.** At the end the server held at most 1.7 GB of its own and 2.7 GB of the graph.
- **Size for North America and Europe.** The extracts are 35.8 GB and 19.6 GB. A graph is 1.0 to 1.5
  times its extract in Europe and 1.3 to 2.3 times in the US. So Europe comes to 37 to 52 GB and North
  America to 26 to 45 GB, 63 to 97 GB together. Timezones and borders add under 1 GB.
- **Build time.** 200 to 340 seconds for each GB of extract, so 3 to 5 hours for both.

What this does not show: the whole graph is larger than the memory, so more of it is read from the
disk than in these runs. The cold columns and the run with 3 GB are the nearest to that, on a
runner's disk and not on gp3.
Before the box takes traffic, the same measurement runs on it with the whole graph. If it misses the
target there, North America and Europe are served from separate 8 GiB boxes. This holds for both
engines. Matrices and isochrones have no target yet: they need one before they are sold with a
latency promise.
