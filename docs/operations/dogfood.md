# Our own apps on MapsHQ

Which of our apps look up addresses or places, what they use today, and how each one moves to MapsHQ
(#113). The list comes from searching every app's code on 2026-12-22 for geocoder calls: the ts-maps
providers, the Stacks maps driver, and direct requests to Nominatim, Photon, Mapbox, Google and the US Census
geocoder.

## Apps

| App | What it looks up | Today | State |
|---|---|---|---|
| wildloop | Places in trip planning | Its own GeoNames gazetteer | Code ready: MapsHQ first, gazetteer behind it, off until it has a key ([wildloop#1022](https://github.com/stacksjs/wildloop/issues/1022)) |
| tipami | Delivery addresses, towns, reverse | Public Photon and Nominatim | To do ([tipami#411](https://github.com/stacksjs/tipami/issues/411)) |
| hq.training | Places in the route planner | Public Photon and Nominatim | To do ([hq.training#493](https://github.com/stacksjs/hq.training/issues/493)) |

No app has switched yet. Each one needs a live key.

## Not switching, and why

| App | Reason |
|---|---|
| votescape | Nothing to look up. A visitor picks one of 50 states on the map or from its page; there is no address field. |
| hqorgs, soulencelaw | They carry the Stacks maps config, but no page or Action calls it. |
| commshq, postline, reportshq, system-cleaner | The only match is Stacks' own skill text about maps. |

Search again when an app gains a location field, and add it to one of the tables.

## Moving an app

1. Run `buddy hq:connect mapshq` in the app. Give it a project and key of its own.
2. Turn on the `internal-account` flag for its team (`/admin/flags`). Its use is metered and left out of
   revenue.
3. Use ts-maps' `MapsHQGeocoder` or the Stacks maps driver, never a request written by hand. Put the old source
   behind it in a `GeocoderChain`.
4. Log which source answered each search. Never log what was typed.
5. File anything awkward as an issue in the repository that causes it.

## What to record

Requests, 5xx rate, median and p95 latency for each internal team are at `/admin/dogfood`. That is time inside
MapsHQ. The app's own logs have the two things the server cannot know: how often it fell back, and how long the
person waited.

| App | Switched on | Fallback rate, 14 days | Median / p95 in the app | Complaints |
|---|---|---|---|---|
| (none yet) | | | | |

Remove an app's fallback after two weeks with a fallback rate below the threshold. Proposed: 1% of searches, not
yet agreed.
