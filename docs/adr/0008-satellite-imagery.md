# ADR 0008: Satellite and aerial imagery

- Status: **proposed**. Decision owner: Chris. Nothing below is decided until Chris accepts it in #167.
- Issue: #167
- Researched: 2026-12-01. Every source in [Sources](#sources) was read on that date. Figures not read
  at a source are marked **estimate** with their basis.

## Context

Customers expect a satellite and a hybrid basemap (#162). Imagery is where licensing is hardest:
the free global mosaics are either coarse or licensed for non-commercial use only, the sharp
imagery is commercial and rarely resellable, and national aerial programmes cover one country
each.

**What ts-maps does today.** `packages/ts-maps/src/core-map/styles/imagery.ts` defaults to Esri
World Imagery
(`server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}`) with the
credit "Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community", and its comment
already tells users to check Esri's terms. The ArcGIS item for that layer states: "This work is
licensed under the Esri Master License Agreement", says the layer "is not intended to be used to
export tiles for offline", and now credits "Esri, Vantor, Earthstar Geographics, and the GIS User
Community". **Interpretation:** the Esri layer is Esri's product under Esri's agreement with each
user. It is not part of MapsHQ, MapsHQ has no right to proxy, cache or resell it, and MapsHQ docs
must not present it as MapsHQ imagery. The ts-maps credit line is also out of date (Maxar is now
credited as Vantor).

## Options

| Option | Resolution and useful zooms | Coverage and recency | Licence | Can MapsHQ serve it as tiles to paying customers? | Cost |
|---|---|---|---|---|---|
| 1. EOxCloudless (Sentinel-2 cloudless mosaic, EOX) | Sentinel-2, 10 m; useful to about z13 | Global, yearly mosaics 2016 and 2018-2025 | 2016: CC BY 4.0. 2018-2025: CC BY-NC-SA 4.0 for non-commercial use; commercial use needs the "EOX Commercial Attribution-RestrictedUse 1.2" licence | 2016: yes under CC BY 4.0 (a bulk copy must come from EOX, not by harvesting its WMTS). 2018 onward: only with an EOX commercial licence **and** a separate sub-licensing agreement ("not allowed by default", "additional fee") | Not published; quote from EOX sales |
| 2. Our own Sentinel-2 composite from Copernicus data | 10 m; to about z13 | Global, as fresh as we rebuild | EU law: free, full and open; reproduction, distribution, communication to the public and adaptation allowed. Notice "Contains modified Copernicus Sentinel data [Year]" | Yes | Hosting **estimate** below is small; the cost is building cloud-free composites (multi-terabyte inputs, weeks of engineering): **estimate**, not costed |
| 3. Landsat (USGS) | 30 m; to about z12 | Global, continuous | USGS: "no restrictions … can be used or redistributed as desired" | Yes | As option 2, with coarser output |
| 4. NAIP (USDA) | 30 to 100 cm; to about z17 | Contiguous US only; each state every 2 to 3 years; AWS holds 2010-2023 | "Public Domain with Attribution" (AWS Open Data registry) | Yes | Requester-pays S3 buckets in us-west-2; hosting **estimate** below |
| 5. National orthophotos (examples) | 5 to 25 cm | One country each | Spain PNOA: at least 25 cm, refreshed every 3 years; licence not stated on the PNOA page (IGN products are CC BY 4.0 under the IGN conditions per licence row S13; to confirm for PNOA). Netherlands Beeldmateriaal: catalogue entries list CC BY 4.0 (not confirmed at PDOK). France BD ORTHO: page did not render | Per country, after a licence row each | Hosting per country |
| 6. Esri World Imagery | Sub-metre in many areas; to z19 in ts-maps | Global | Esri Master License Agreement | No: not ours to proxy or resell; each customer needs their own Esri terms | Esri's pricing to the customer |
| 7. Mapbox Satellite | To z22 in places | Global | Mapbox Product Terms (Oct 20, 2026) | No: §2.8.1 forbids distributing Licensed Map Content "by proxying"; §2.8.2 forbids using it to enhance imagery | Raster Tiles API: 750,000 tiles free, then $0.25 per 1,000 (to 2 M) |
| 8. Google Map Tiles API (2D satellite) | High | Global | Google Maps Platform Terms (last modified August 26, 2026) | No: §3.2.3(e) "No Use With Non-Google Maps"; MapsHQ styles are non-Google maps | 2D Map Tiles: 100,000 free, then $0.60 per 1,000 (to 1 M) |
| 9. MapTiler Satellite | High | Global | MapTiler terms | Only on a Custom contract: "The only plan which allows reselling is the CUSTOM plan" | Custom, not published |
| 10. Direct commercial licence (Vantor/Maxar, Airbus, Planet, Nearmap) | 30 cm to 5 cm | Varies | Negotiated | Only under a negotiated redistribution licence | Not published |

### Hosting estimates

- **Global Sentinel-2-class mosaic, NA + EU, z0-13.** Tile count from bounding boxes (North
  America -170 to -50 lon, 14 to 72 lat; Europe -25 to 45 lon, 34 to 72 lat): 10,949,925 tiles
  at 256 px. Twelve z13 JPEG tiles sampled from EOX's 2024 WMTS on 2026-12-01: land tiles 7.7 to
  17.8 KB (about 12.7 KB average), ocean tiles 0.1 to 3.2 KB. With an **estimated** 45% land
  share: about 70 GB, about $1 a month at $0.015 per GB-month on R2, and at most about $49 of
  Class A writes ($4.50 per million) per build if every tile is written back once.
- **NAIP, contiguous US, z14-17.** The contiguous-US bounding box (-125 to -66 lon, 24 to 50 lat)
  holds 344,653,803 tiles at z14-17 (85,160,646 at z14-16). **Estimates:** about 60% land
  (8.1 M km² of land in a box of about 13.4 M km²) and about 25 KB per aerial JPEG tile (not
  measured; typical for 256 px aerial JPEG). That gives about 5.2 TB to z17 ($78 a month,
  about $930 of writes per build) or about 1.3 TB to z16 ($19 a month, about $230 of writes).
  Building it means reading NAIP from requester-pays buckets; that transfer cost is not
  estimated here.
- Egress from R2 is free; reads are $0.36 per million Class B operations on edge-cache misses.

## Recommendation

**No MapsHQ imagery at launch. Then imagery by zoom range, in two steps, each a decision of its
own.**

1. **Launch.** MapsHQ ships no imagery and says so. The hybrid style (#162) is listed as
   "bring your own imagery": it takes an imagery URL and credit from the customer. Docs and the
   comparison pages (#117) state that MapsHQ has no satellite layer. ts-maps keeps Esri as a
   no-key default for its own users but its docs say plainly that Esri's terms apply and that it
   is not a MapsHQ service; its credit line is updated to "Vantor".
2. **Step 1, low and mid zooms (z0-13), global.** Ask EOX for a quote for the current
   EOxCloudless year as data (COG or MBTiles) **with** the sub-licensing agreement MapsHQ needs to
   serve tiles to paying customers. If the quote fits, host it as a PMTiles archive in the
   existing R2 bucket behind the tiles Worker (about 70 GB, about $1 a month). If it does not,
   the fallback is option 2, our own Sentinel-2 composite, which is free to license but a real
   engineering project. The 2016 CC BY 4.0 mosaic is usable now but ten years old; it is a
   stop-gap only if Chris wants imagery before step 1.
3. **Step 2, high zooms where open data exists.** NAIP for the contiguous US (z14-16 first,
   about 1.3 TB), then national orthophotos country by country, each only after its own row in
   `docs/legal/data-licences.md`. Outside those areas the map overzooms the z13 layer.
4. **Not recommended:** reselling Esri, Mapbox, Google or MapTiler imagery (their terms forbid
   it without a custom contract) and direct commercial high-resolution licences until revenue
   justifies a negotiated deal.

## Consequences

- `config/mapshq.ts` keeps the imagery source unset until a step is accepted; `/v1/styles` lists
  hybrid with `imagery: "customer"` (#162 references this ADR).
- ts-maps change (upstream): update `ESRI_WORLD_IMAGERY_ATTRIBUTION` to Esri's current credit and
  reword the docs that imply bundled imagery.
- The tiles Worker needs raster PMTiles support (the same upstream ts-maps change as ADR 0007).
- Follow-up issues, filed only when Chris accepts the matching step: (a) request and evaluate the
  EOX quote; (b) imagery build job and archive; (c) NAIP z14-16 build; (d) per-country orthophoto
  licence rows; (e) imagery metering, since raster tiles are larger and the tile meter (#160)
  must price them.
- Comparison pages must list satellite imagery as a Mapbox and Google strength.

## Open questions for Chris

1. Is "no imagery at launch" acceptable for the launch comparison story?
2. Budget ceiling for the EOX commercial and sub-licensing quote, so step 1 can be decided without
   another round.

## Sources

All read 2026-12-01.

- ts-maps imagery default: `packages/ts-maps/src/core-map/styles/imagery.ts` (stacksjs/ts-maps)
- Esri World Imagery item, licence and credit fields:
  https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9 (fields read from
  https://www.arcgis.com/sharing/rest/content/items/10df2279f9684e4a9f6a7f08febac2a9?f=json)
- EOxCloudless licence summary: https://cloudless.eox.at/documentation/license
- EOxCloudless pricing and year licences: https://cloudless.eox.at/pricing
- EOX WMTS (tile sizes sampled): https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg
- Legal notice on the use of Copernicus Sentinel Data and Service Information (European
  Commission): https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice
- USGS, restrictions on Landsat data: https://www.usgs.gov/faqs/are-there-any-restrictions-use-or-redistribution-landsat-data
- NAIP on AWS: https://registry.opendata.aws/naip/
- PNOA (Spain): https://pnoa.ign.es/
- Netherlands aerial imagery catalogue entries (secondary for licence):
  https://data.overheid.nl/dataset/77581-luchtfoto-beeldmateriaal-2026-5cm---8cm-rgb-open-data
- France BD ORTHO (did not render): https://cartes.gouv.fr/rechercher-une-donnee/dataset/IGNF_BD-ORTHO
- Mapbox pricing (Raster Tiles API): https://www.mapbox.com/pricing
- Mapbox Product Terms (October 20, 2026): https://www.mapbox.com/legal/product-terms
- Google Maps Platform pricing: https://developers.google.com/maps/billing-and-pricing/pricing
- Google Maps Platform Terms of Service (last modified August 26, 2026), §3.2.3(e):
  https://cloud.google.com/maps-platform/terms
- MapTiler Cloud pricing: https://www.maptiler.com/cloud/pricing/
- Cloudflare R2 pricing: https://developers.cloudflare.com/r2/pricing/
