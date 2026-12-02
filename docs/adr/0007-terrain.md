# ADR 0007: Terrain source, encoding and hosting

- Status: **proposed**. Decision owner: Chris. Nothing below is decided until Chris accepts it in #166.
- Issue: #166
- Researched: 2026-12-01. Every source in [Sources](#sources) was read on that date. Figures not read
  at a source are marked **estimate** with their basis.

## Context

ts-maps renders 3D terrain and hillshade from a `raster-dem` source in Terrarium or Mapbox RGB
encoding. Its README points users at the public AWS Terrain Tiles bucket
(`s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`). MapsHQ needs its own
`GET /v1/terrain.json` (TileJSON) that hillshade, terrain and the later elevation API (#178) share,
keyed like the vector tiles.

The vector tiles already live in the `wildloop-tiles` R2 bucket as PMTiles archives and are served
by the tiles Worker (stacksjs/wildloop `cloud/workers/tiles.ts`), which cuts each tile out of the
archive once, stores it back in the bucket and serves it from Cloudflare's edge cache after that.
That Worker is built on `createTileWorker` from `ts-maps/worker`, which today serves only MVT
archives (`packages/ts-maps/src/worker/tile-worker.ts` rejects any other `tileType` and only
matches `.pbf` paths).

## Options: elevation data

| Source | Resolution | Coverage | Licence | Commercial use and redistribution | Freshness |
|---|---|---|---|---|---|
| **Copernicus DEM GLO-30** | 1 arc second (about 30 m). Vertical accuracy under 4 m absolute (90% linear error) | Global land, about 149 million km²; a small set of tiles over specific countries is not released publicly (Copernicus spreadsheet, not opened here). 26,450 tiles in `tileList.txt` | "Licence for the use of the Copernicus WorldDEM-30" (ESA, issued 21/02/2025) | Art. 4 grants reproduction, distribution, communication to the general public, and adaptation, modification and combination with other data; Art. 5: free of charge. No non-commercial restriction | Copernicus DEM 2021 release; "no updates" except the public tile list |
| Copernicus DEM GLO-90 | 3 arc seconds (about 90 m) | Global land, all tiles | Licence for the Copernicus WorldDEM-90, same terms as GLO-30 | Same as GLO-30 | As GLO-30 |
| AWS Terrain Tiles (Mapzen/Tilezen "joerd") | Mixed by zoom: ETOPO1 z0-3, GMTED z4-6, SRTM 30 m z7+, EU-DEM 30 m at z9, 3DEP 10 m (US) and national lidar at z10-15 | Global, z0-15, already in Terrarium | Per source: SRTM, 3DEP, ETOPO1 public domain; GMTED "no access restrictions"; Canada OGL; UK OGL v3; Norway and Australia CC BY 4.0; Austria CC BY 3.0 AT; NZ CC BY 3.0 NZ; INEGI terms; EU-DEM licence **not stated** on the attribution page | Commercial use not addressed by Tilezen; each source's terms apply. The attribution page quotes an SRTM copyright assertion for products distributed outside the US | Built 2016-2017; "Regular updates are not planned" |
| NASA SRTM GL1 v3 | 30 m | 56° S to 60° N only: misses Alaska, most of Canada, Iceland and northern Scandinavia | NASA: "openly shared, without restriction" | Yes | 2000 mission |
| FABDEM (forests and buildings removed from GLO-30) | 30 m | 60° S to 80° N | Free version reported as CC BY-NC-SA 4.0 by community catalogues; **not confirmed** at the publisher. Commercial licence sold by Fathom | Non-commercial unless licensed | 2022 |
| Mapbox Terrain-DEM, MapTiler Terrain | Up to z14 (Mapbox) | Global | Commercial terms | Mapbox Product Terms 2.8.1 forbid distributing Licensed Map Content "by proxying"; MapTiler allows reselling only on its Custom plan | Vendor-maintained |

**Interpretation.** GLO-30 is the only candidate with one licence, global coverage including the
Arctic parts of the launch area, and explicit rights to redistribute modified data to the public.
Its obligations (Art. 6) are:

1. Credit: "© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under
   COPERNICUS by the European Union and ESA; all rights reserved."
2. Because tiles are reprojected and re-encoded, the adapted-data notice: "produced using
   Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018
   provided under COPERNICUS by the European Union and ESA; all rights reserved".
3. The liability sentence in the customer terms or legal notice covering the tiles: "The
   organisations in charge of the Copernicus programme by law or by delegation do not incur any
   liability for any use of the Copernicus WorldDEM-30".
4. No implied endorsement, and the same obligations passed to customers who redistribute (Art.
   6(e)), which #87's customer terms must carry.

GLO-30 is a surface model: forest canopy and buildings are in the heights. At hillshade and
terrain zooms (up to about 12) that is acceptable; for the point elevation API (#178) it must be
documented as surface height, not ground height.

## Options: encoding

| Encoding | Decode | Precision | Range | Clients |
|---|---|---|---|---|
| **Terrarium** | `(R * 256 + G + B / 256) - 32768` | 1/256 m | -32,768 to 32,767 m | ts-maps (`encoding: 'terrarium'`), MapLibre, Mapbox GL |
| Mapbox RGB | `-10000 + ((R * 256 * 256 + G * 256 + B) * 0.1)` | 0.1 m | -10,000 m upward | ts-maps (`encoding: 'mapbox'`), MapLibre, Mapbox GL |

Either works in ts-maps. Terrarium is what the current ts-maps docs and tests use, so switching
users to MapsHQ is a URL change with no encoding change.

## Options: hosting

| Option | Data | Storage | Monthly cost | Risks |
|---|---|---|---|---|
| A. Proxy AWS Terrain Tiles through the tiles Worker, edge-cached | Mixed sources above | None of ours | About $0: AWS hosts the bucket under its Open Data programme; Worker requests fall inside the plan already paid for vector tiles | Licence set is mixed and partly unstated (EU-DEM); data frozen since 2017; we depend on a bucket we do not control; a 9-source attribution string |
| **B. Build our own from GLO-30, store as one PMTiles archive in the existing R2 bucket, served by the same Worker** | GLO-30 | **Estimate** 70 to 285 GB for NA + EU at z0-12 (basis below) | **Estimate** $1 to $5 storage plus about $12 one-off for writes (basis below) | GLO-30 is a surface model; build machine needed; the Worker needs raster support (upstream ts-maps) |
| C. As B, with US 3DEP 1/3 arc second (10 m) and national lidar where open | GLO-30 plus 3DEP and national sources | Larger than B (z13-14 over the US) | More storage and a more complex build | More licences to track; mixed vertical datums |
| D. Licensed commercial terrain | Vendor | None | Not published for resale | Mapbox terms forbid proxying; MapTiler resale only on a Custom contract |

### Size and cost basis for B (estimates)

- **Tile count, measured from bounding boxes.** Web Mercator tiles covering North America
  (-170 to -50 lon, 14 to 72 lat) and Europe (-25 to 45 lon, 34 to 72 lat): 2,743,381 tiles at
  256 px for z0-12 (2,055,632 at z12 alone), or 687,749 tiles at 512 px for z0-11 (the same pixel
  resolution: about 38 m per pixel at the equator, about 24 m at 50° N, which matches 30 m data).
- **Bytes per tile, sampled.** 18 Terrarium tiles fetched from the AWS bucket on 2026-12-01: land
  tiles at z12 averaged about 104 KB (27 KB to 138 KB), flat ocean tiles 757 bytes. Our own
  encoding of GLO-30 will differ; these are the nearest measured proxy.
- **Land share.** Not measured. Estimate 40 to 50% of tiles carry land, from the land area of
  the two bounding boxes (about 36% for North America, about 55% for Europe by area, with
  Mercator over-weighting the land-heavy Arctic).
- **Storage.** 2.74 M tiles x (0.45 x 104 KB + 0.55 x 0.75 KB) ≈ 130 GB central estimate; 285 GB if
  every tile were land-sized; about 70 GB if ocean tiles are left out of the archive and the
  client overzooms or treats them as sea level. At $0.015 per GB-month (R2 Standard, first 10 GB
  free) that is about $1 to $4.30 a month.
- **Writes.** One PMTiles archive is a single multipart upload; the Worker's tile store writes
  each tile back once on first request. At most 2.74 M Class A writes x $4.50 per million ≈
  $12.35 per full build if every tile is eventually requested.
- **Reads.** Edge-cache hits do not touch R2. Misses are Class B reads at $0.36 per million, and
  Worker requests are $0.30 per million beyond the 10 M included in the $5 Workers Paid plan.
  Egress from R2 is free. At 10 M terrain tile requests a month with no cache hits at all, reads
  would cost about $3.60 plus at most $3 of Worker requests.
- **Build.** **Estimate**: NA + EU land is about 4,000 of the 26,450 GLO-30 tiles (land area
  divided by the area of a 1° tile at mid latitudes); three tiles sampled at 27 to 42 MB give
  about 120 GB read from the public `copernicus-dem-30m` bucket. A `c7g.4xlarge` (16 vCPU,
  32 GiB, $0.58 per hour on demand in us-east-1, AWS price list published 2026-12-01) for an
  estimated 4 to 8 hours is $2.32 to $4.64 per build. Builds are rare: GLO-30 is not updated.

## Recommendation

**Option B, Copernicus GLO-30, Terrarium-encoded, lossless PNG, 512 px tiles at z0-11, one
PMTiles archive (`terrain/<version>.pmtiles`) in the existing R2 bucket, served through the same
tiles Worker on `tiles.mapshq.org` and keyed the same way.** Ocean tiles are left out of the
archive and the Worker answers them with an empty 204 or a sea-level tile, whichever ts-maps
handles best (to be settled in the implementation issue).

Reasons: one licence that explicitly allows redistribution of adapted data to the public; global
coverage including northern Canada, Alaska, Iceland and Scandinavia that SRTM lacks; a few
dollars a month; no dependence on a frozen third-party bucket; and the same bucket, Worker,
keying and edge cache as the vector tiles. Option C stays open as a later quality upgrade for the
US once customers ask for z13+ detail.

## Consequences

- **Upstream first (ts-maps).** `createTileWorker` must serve raster PMTiles archives (PNG and
  WebP tile types, a `.png`/`.webp` path, the right `Content-Type` and TileJSON with
  `encoding`). This is a stacksjs/ts-maps change, per the no-workarounds rule; #166 is
  `upstream-blocked` until it lands.
- **Build job.** A self-terminating build machine (the ADR 0006 pattern, stacksjs/ts-cloud#262)
  reads GLO-30 COGs directly from S3, mosaics NA + EU, encodes Terrarium tiles, writes the PMTiles
  archive and uploads it with the same publish script as the planet archive.
- **Attribution.** A `DataSource` row for Copernicus GLO-30 with the adapted-data notice; the
  TileJSON `attribution` and `GET /v1/attribution` carry it; the liability sentence and the
  pass-through of Art. 6 go into the customer terms (#87) and the attributions page.
- **Docs.** ts-maps docs swap the AWS Terrain Tiles example for the MapsHQ TileJSON (with the AWS
  bucket kept as the no-key alternative and its own attribution).
- **Elevation API (#178).** Reads the same archive; responses say heights are surface heights.
- **Not chosen.** Option A would leave EU-DEM's licence unknown and freeze the data at 2017;
  Option D cannot be resold.

## Open questions for Chris

1. Accept GLO-30 as a surface model, or require bare-earth heights (which would mean a licensed
   FABDEM or a per-country lidar build)?
2. Max zoom: z11 at 512 px as proposed, or also publish z12 at 512 px (4x the tiles) for close-up
   3D views?

## Sources

All read 2026-12-01.

- Copernicus DEM collection description and licence links:
  https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM
- Licence text (ESA, "Copernicus Contributing Mission Data Access Licence", issued 21/02/2025;
  includes the WorldDEM-30 and WorldDEM-90 public licences):
  https://dataspace.copernicus.eu/sites/default/files/media/files/2025-06/copernicus_contributing_mission_data_access_v2_cop_dem_licenses.pdf
- Copernicus DEM on AWS (buckets, format, non-released tiles): https://registry.opendata.aws/copernicus-dem/
  and https://copernicus-dem-30m.s3.amazonaws.com/readme.html; tile list:
  https://copernicus-dem-30m.s3.amazonaws.com/tileList.txt (26,450 lines); tile sizes from HTTP
  `Content-Length` of three tiles (N46 E010, N39 W106, N52 E005)
- AWS Terrain Tiles: https://registry.opendata.aws/terrain-tiles/
- Tilezen attribution and source licences: https://github.com/tilezen/joerd/blob/master/docs/attribution.md
- Tilezen data sources and zooms: https://github.com/tilezen/joerd/blob/master/docs/data-sources.md
- Tilezen formats (Terrarium decode): https://github.com/tilezen/joerd/blob/master/docs/formats.md
- NASA SRTM GL1 v3: https://www.earthdata.nasa.gov/data/catalog/lpcloud-srtmgl1-003
- Mapbox Terrain-DEM (Mapbox RGB decode, z14): https://docs.mapbox.com/data/tilesets/reference/mapbox-terrain-dem-v1/
- Mapbox Product Terms (October 20, 2026), §2.8.1:
  https://www.mapbox.com/legal/product-terms
- MapTiler Cloud pricing (resale only on Custom): https://www.maptiler.com/cloud/pricing/
- FABDEM licence (secondary only): https://gee-community-catalog.org/projects/fabdem/ ; Fathom
  licensing page: https://www.fathom.global/insight/fabdem-download/
- Cloudflare R2 pricing: https://developers.cloudflare.com/r2/pricing/
- Cloudflare Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/
- AWS EC2 on-demand prices, us-east-1 Linux (feed behind https://aws.amazon.com/ec2/pricing/on-demand/,
  publication date 2026-12-01T19:55:09Z):
  https://b0.p.awsstatic.com/pricing/2.0/meteredUnitMaps/ec2/USD/current/ec2-ondemand-without-sec-sel/US%20East%20(N.%20Virginia)/Linux/index.json
