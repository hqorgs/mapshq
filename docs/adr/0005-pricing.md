# ADR 0005: Plans, pricing and billing units

- Status: accepted (decision by Chris, 2026-12-01)
- Issue: #13

## Billing units

- **Typeahead** is billed per **session**: up to 50 `/v1/suggest` calls and one `/v1/retrieve`
  sharing a `session_token`, ending at the retrieve or after 120 seconds idle (#54). A session
  without a retrieve is still one session.
- **Every other endpoint** is billed per **request**: `/v1/search`, `/v1/reverse`, `/v1/verify`,
  and each row of a batch job.
- **Routing** ([ADR 0006](0006-routing-engine.md)) draws on the same requests allowance:
  directions, map matching and elevation count one per request, a matrix one per element (origins
  times destinations), isochrones one per contour, and optimization one per stop.
- **Tiles** are counted, not billed, at launch (#160). The unit is a **served tile**: a 200, 204
  (empty), 206 or 304 from tiles.mapshq.org, from any cache tier alike; refusals do not count and
  TileJSON documents are counted apart. Counts are Analytics Engine's sampled estimates. Billing
  them needs an allowance per plan and a soft policy (keep serving past it, never blank an open
  map), decided with the next pricing change; until then tile usage is shown, never limited.
- **Permanent geocoding** (storing results) was left out of the first version of this record. It has
  since shipped as its own plan feature, `permanentGeocoding`, and its own meter, counted apart from
  requests (#144).

## Plans

| Plan | Price | Included sessions / month | Included requests / month | Overage | Rate limit | Seats |
|---|---|---:|---:|---|---|---|
| Free | $0 | 10,000 | 10,000 | none: hard cap, then `429` with an upgrade link | 10 req/s per key | 1 |
| Pro | $29 / month | 100,000 | 100,000 | $1.50 per 1,000 sessions, $0.75 per 1,000 requests | 50 req/s per key | 5 |
| Business | $199 / month | 1,000,000 | 1,000,000 | $1.00 per 1,000 sessions, $0.50 per 1,000 requests | 200 req/s per key | 20 |
| Enterprise | contract | custom | custom | custom | custom | unlimited |

- Free requires visible "Powered by MapsHQ" attribution in the UI that shows results; paid plans do
  not. Data-source attribution (`/v1/attribution`) applies to every plan.
- Paid plans have a soft cap: overage is billed, and warnings go out at 80% and 100% of the
  included amount (#80, #81). Customers can set a spend cap (#202).
- A postcode's address list (`GET /v1/postcodes/{country}/{code}?include=addresses`, #156) is paged;
  the largest page is 25 addresses on Free, 100 on Pro and 500 on Business (`postcodeAddresses`).
- IP geolocation (`GET /v1/ip`, #157, ADR 0010) is a paid-plan feature (`ipGeolocation`): Pro and
  Business, billed as requests (`ip_requests`). Free is refused with `403 plan_not_entitled`.
  `proximity=ip` on typeahead is on every plan.
- Points of interest (`types=poi` on suggest, search and reverse, #145) are a paid-plan feature
  (`poiSearch`): Pro and Business, billed like the request they are part of. Free is refused with
  `403 plan_not_entitled`. They are served only once a release carries them
  (`docs/benchmarks/poi.md`).
- Permanent geocoding (`permanent=true`, #144) is a paid-plan feature: Pro includes 10,000 permanent
  requests a month and Business 100,000; past them $3.00 and $2.00 per 1,000. Free is refused with
  `403 plan_not_entitled`.
- Annual billing: two months free (Pro $290 / year, Business $1,990 / year).
- Trials: none; the Free plan is the trial.

## Reference prices

- Mapbox Search Box, preview pricing: about $3.00 per 1,000 sessions after 500 free, falling to
  $2.50 at volume; standard pricing has been reported at $11.50 per 1,000 above 2,500 free
  sessions. Source: PricingSaaS change log for Mapbox, week 40 of 2026, and Mapbox pricing docs,
  both read 2026-12-01. Re-check at launch.

MapsHQ's Pro overage ($1.50 per 1,000 sessions) is half of Mapbox's preview rate, and its free
allowance is 20 times Mapbox's preview allowance.

## Machine-readable copy

`docs/adr/0005-plans.json` holds these plans as data. `tests/unit/plans-adr.test.ts` compares it with
`config/saas.ts`, which the pricing page is generated from, so a price or an allowance changes in both
or in neither.
