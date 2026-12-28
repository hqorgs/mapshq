# ADR 0009: Traffic data for routing and tiles

- Status: **proposed**. Decision owner: Chris. Nothing below is decided until Chris accepts it in #179.
- Issue: #179. Depends on ADR 0006 (zig-routing, #172).
- Researched: 2026-12-01. Every source in [Sources](#sources) was read on that date. Figures not read
  at a source are marked **estimate** with their basis.

## Context

Mapbox and Google both sell traffic-aware routing and a live traffic layer. Customers will ask
whether MapsHQ has it. There is no open dataset of live or typical road speeds covering North
America and Europe at the level the commercial feeds reach; what exists openly is motorway
detector data from some road authorities.

### What the routing engine can consume

zig-routing takes both kinds of speeds that Valhalla does, in files beside the graph:

- **Historical (predicted) speeds**, `traffic-pred.bin`: per edge a free-flow speed, a constrained
  speed and an optional weekly profile of 2,016 five-minute speeds, compressed to DCT coefficients.
  Requests use them through `date_time`. `zr traffic learn-predicted` can also learn them from
  timestamped traces, which is what option E below would supply.
- **Live speeds**, `traffic-live.bin`: one record per drivable edge, written in place by a feeder and
  read by the running server.
- Either way the input is speeds keyed to graph edges. A commercial feed keyed to its own segment
  ids (TMC, OpenLR) needs map matching to OSM first.

### What ts-maps already supports on the client

- `TrafficLayer` (`core-map/traffic/TrafficLayer.ts`): a traffic flow overlay from any vector tile
  source, with Mapbox Traffic v1 and TomTom flow tiles built in, plus TomTom incidents. Each
  needs the **customer's own** key with that provider.
- `Route.traffic` and `Route.typicalDuration` (`core-map/services/types.ts`), filled by the Mapbox
  (`duration_typical`) and Google providers; turn-by-turn uses them to report delay.

So a MapsHQ customer can already show Mapbox or TomTom traffic on a MapsHQ map under their own
contract with that vendor, without MapsHQ reselling anything.

## Options

| Option | Coverage | Update frequency | Licence for serving through the MapsHQ API | Price |
|---|---|---|---|---|
| A. **No traffic** | n/a | n/a | n/a | $0 |
| B. Open road-authority feeds (EU national access points; US state feeds) | Mostly motorways and primary roads. EU Delegated Regulation 2022/670 requires real-time data (traffic volume, speed, queues, travel times) through national access points; outside the TEN-T, motorways and primary roads those duties apply only after a transition that ends 31 December 2027 | Real time (minutes) | Per country and state. Road authorities must give access "on a non-discriminatory basis"; the regulation does not make the data free or set a licence. Example: NDW (Netherlands) publishes DATEX II speed and travel-time files openly; its licence text was not read. US state feeds: not reviewed | Free to fetch; per-feed integration and map matching to OSM |
| C. Historical typical speeds built from open data | Only where B has history, i.e. motorways in some countries | Monthly or yearly rebuild | As B | As B, plus a build job |
| D. Licensed live and typical feed (TomTom, HERE, INRIX; Mapbox Traffic Data) | NA + EU, all road classes | Live every few minutes; typical monthly | Mapbox Product Terms §2.12.1: no resale or re-syndication of Mapbox Traffic Data. TomTom and HERE developer terms could not be read here (TomTom's developer terms page rendered without text; HERE's pricing page returned 403); redistribution through a third-party API is normally a negotiated licence (**interpretation**) | Not published for redistribution. TomTom lists free monthly allowances (Routing API 20K requests, flow and incident tiles 200K) but no redistribution price |
| E. Customer-contributed probe data | Wherever customers' fleets drive | Live | Our own data, under a data processing agreement with each customer | Engineering plus privacy work; useful only at fleet scale |

### What competitors charge for traffic (for the comparison pages)

- **Google Routes:** traffic-aware routing (`TRAFFIC_AWARE`, `TRAFFIC_AWARE_OPTIMAL`) is billed
  as Compute Routes **Pro**: 5,000 free a month, then $10.00 per 1,000 (Essentials is $5.00).
- **Mapbox Directions:** routes are described as "traffic- and incident-aware" with no separate
  traffic SKU: 100,000 free, then $2.00 per 1,000.

## Recommendation

**Option A at launch and through milestone 10: no traffic, stated plainly.**

- MapsHQ routing (ADR 0006) uses speeds from OSM road class and speed limits. The API
  returns no `typicalDuration` and `traffic: false`, and docs say ETAs are free-flow estimates.
- The comparison pages list live and typical traffic as a Mapbox and Google strength.
- Docs show how to add a vendor traffic layer with the customer's own Mapbox or TomTom key
  through ts-maps' `TrafficLayer`, which needs nothing from MapsHQ.

**Revisit (a separate decision) when either trigger is met:**

1. Routing revenue or a named customer justifies a licensed feed: ask TomTom and HERE for written
   redistribution terms and price for typical speeds first (cheaper and static; fits the
   engine's predicted-speed model), live second, as a paid add-on with its own `config/saas.ts`
   entitlement.
2. A customer offers fleet probe data under a data processing agreement, making option E a
   pilot.

Option B/C is not recommended on its own: motorway-only coverage in some countries would make
ETAs inconsistent across borders, and each feed is its own licence and integration.

## Consequences

- No `DataSource` row, no add-on entitlement and no implementation issues now.
- #117's comparison pages and the routing docs state "no traffic" (this ADR is the citation).
- If a feed is later chosen: a map-matching job from vendor segments to graph edges, a monthly
  rebuild of the predicted speeds on the build machine, a `traffic` add-on in
  `config/saas.ts`, and the vendor's attribution in responses.
- Live speeds go into `traffic-live.bin` beside the graph, which a feeder writes in place while the
  server runs. Only the feeder and the feed itself would have to be costed.

## Open questions for Chris

1. Is "no traffic, bring your own vendor layer" acceptable for launch positioning?
2. Should MapsHQ request TomTom and HERE redistribution quotes now, so the revisit has numbers?

## Sources

All read 2026-12-01.

- zig-routing (read 2026-12-28): https://github.com/zig-utils/zig-routing, `docs/design/engine-and-format.md`
  and `docs/experiments/historical-speeds.md`
- Valhalla historical traffic: https://valhalla.github.io/valhalla/concepts/historical-traffic/
- ts-maps `TrafficLayer`, `Route` types and providers: stacksjs/ts-maps
  `packages/ts-maps/src/core-map/traffic/TrafficLayer.ts`,
  `packages/ts-maps/src/core-map/services/types.ts`,
  `packages/ts-maps/src/core-map/services/providers/Mapbox.ts`, `.../Google.ts`
- Commission Delegated Regulation (EU) 2022/670 (real-time traffic information services):
  https://eur-lex.europa.eu/eli/reg_del/2022/670/oj/eng
- NDW open data (Netherlands): https://opendata.ndw.nu/
- Mapbox Product Terms (October 20, 2026), §2.12: https://www.mapbox.com/legal/product-terms
- Mapbox traffic data products: https://docs.mapbox.com/data/traffic/guides/data.md
- Mapbox pricing (Directions): https://www.mapbox.com/pricing
- TomTom pricing (free allowances): https://docs.tomtom.com/pricing
- TomTom developer terms (did not render): https://docs.tomtom.com/legal/terms-and-conditions
- HERE pricing (403): https://www.here.com/get-started/pricing
- Google Routes usage and billing: https://developers.google.com/maps/documentation/routes/usage-and-billing
- Google Maps Platform pricing: https://developers.google.com/maps/billing-and-pricing/pricing
