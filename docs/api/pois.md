# Points of interest

`types=poi` on `GET /v1/suggest`, `GET /v1/search` and `GET /v1/reverse`

Businesses, landmarks, stations, parks and other named places, from the Overture Maps places theme
(#145). A point of interest is one more result type next to addresses, streets, places and
postcodes. It comes back in the same `GeocodingResult` shape, so ts-maps' `SearchControl` and
`GazetteerGeocoder` show it without changes.

Available on **Pro and Business** (the `poiSearch` plan feature). Keys need the `geocode` scope.
On Free, `types=poi` is refused with `403 plan_not_entitled` and an `upgrade_url`, before the
request is metered. Where the serving release carries no points of interest
(`MAPS_POI_ENABLED` off), `types=poi` answers `400 invalid_parameter` on every plan.

## Asking for them

Points of interest are opt-in: a request without `types` searches addresses, streets, places and
postcodes exactly as before. Name them to include them:

```
GET /v1/suggest?q=louvre&types=poi
GET /v1/suggest?q=gare de lyon&types=poi,address,street
GET /v1/search?q=cafe de flore&types=poi&lat=48.85&lng=2.33
GET /v1/reverse?lat=48.8607&lng=2.3378&types=poi
```

- **Typeahead and search** match the place's name and its other names (`Louvre Museum`), with the
  same prefix and typo rules as streets. `lat`/`lng` (or `proximity`) put the nearer of two
  places with the same name first. `countries` and `bbox` filter them like any other result.
- **Reverse** with `types=poi` returns the nearest points of interest within 250 m
  (`config.mapshq.reverse.streetFallbackMeters`), closest first, with
  `X-MapsHQ-Precision: poi`. When `types` also names other types and nothing is that close,
  the usual address, street and place cascade answers (`reverse.md`). A reverse request without
  `types=poi` never returns one.
- **Retrieve**: a point of interest's id (`mhq:poi:<n>`) works with `GET /v1/retrieve/{id}` like
  any other.

An operator can add points of interest to the default types (`config.mapshq.poi.inDefaultTypes`).
This applies only to suggest and search, and only for plans that include them. Free keeps the
old default, and the result cache never shares an answer between the two.

## Categories

`GET /v1/categories` lists the public categories (`coffee`, `restaurant`, `pharmacy`, `hospital`,
`grocery`, `fuel`, `ev_charging`, `hotel`, `bank`, `atm`, `parking`, `transit`, `airport`, `park`,
`bakery`, `bar`, `gym`, `museum`, `library`, `post_office`) with their labels in twelve languages
(`?language=de`). Each maps to Overture categories (`resources/search/categories.json`): a place
takes the most precise one its taxonomy path has, so an EV charger is `ev_charging`, not `fuel`.
Most places, such as offices and services, have none.

- **`categories=coffee,bakery`** (up to 10) narrows points of interest to those categories. It
  implies `types=poi`, so it follows the same plan and release rules; with any other type in
  `types` it answers `400 invalid_parameter`, as it does for an unknown category.
- **Category search**: when `types` includes `poi`, a query that is only a category phrase, with
  or without a proximity phrase (`near me`, `nearby`, and their French, German, Spanish, Italian,
  Dutch, Swedish, Finnish, Portuguese and Polish forms: `pharmacy`, `coffee near me`,
  `apotheke in der nähe`, `café près de moi`), returns that category's places nearest first,
  within `config.mapshq.poi.maxCategoryRadiusMeters` (25 km) of `lat`/`lng` or inside `bbox`.
  An address that contains a category word (`10 Park Lane`, `Bank Street`) is never read as one.
- Without a location, suggest answers with one category suggestion (`id: "mhq:category:pharmacy"`,
  `properties.suggestion_kind: "category"`, `center` 0,0) for the client to repeat the query with
  `categories=pharmacy` and a location. It is not a place and `GET /v1/retrieve` does not know it.
  Search, which must answer with places, searches the text instead.

## The result

```json
{
  "id": "mhq:poi:4127391120594181213",
  "text": "Musée du Louvre, Rue de Rivoli, 75001 Paris",
  "placeType": "poi",
  "center": { "lat": 48.8606, "lng": 2.3376 },
  "relevance": 0.98,
  "properties": {
    "id": "mhq:poi:4127391120594181213",
    "name": "Musée du Louvre",
    "type": "museum",
    "house_number": null,
    "housenumber": null,
    "street": "Rue de Rivoli",
    "road": "Rue de Rivoli",
    "unit": null,
    "postcode": "75001",
    "city": "Paris",
    "state": "Île-de-France",
    "country_code": "fr",
    "accuracy": "centroid",
    "source": "overture-places-fr",
    "category": "museum",
    "categories": ["museum"]
  }
}
```

- **`placeType`** is `poi`. **`properties.category`** (also in `type`, which ts-maps reads) is
  the place's Overture basic category: `museum`, `cafe`, `metro_station`, `hospital`. New
  categories appear when Overture adds them. **`properties.categories`** holds the place's public
  category (above), when it has one.
- **`text`** is the name followed by the place's own address, formatted for its country. A place
  whose source gives no address shows its name, locality and postcode.
- **The address** is the one the source gives for the place. It is not matched against the
  address index, so its house number can be missing or differ from a nearby address point.
- **`center`** is the place's point as Overture gives it (`accuracy: "centroid"`). There is no
  `confidence`: that property describes house-number resolution.
- **`source`** is `overture-places-<cc>`, and `/v1/attribution` lists it (below).

## What is kept

A release keeps the places that are open (or have no operating status), have a name and a
category, have an Overture confidence of at least `config.mapshq.poi.minConfidence`, and lie in a
launch country. Of those it keeps the `config.mapshq.poi.maxDocuments` most important, so the
search index stays inside the box's memory budget. Importance blends the category (landmarks and
transport above shops), the confidence, whether the place belongs to a brand, and how many sources
agree. `docs/benchmarks/poi.md` has the counts, the cut-off and the memory it costs.

Overture's GERS id gives each place a stable MapsHQ id across releases. A place that closes, or
falls below the cut-off, leaves the next release; its id then redirects or answers 410, like any
retired id (#58).

## Attribution and licences

Every answer with a point of interest credits the places data in `attribution`, and
`GET /v1/attribution` lists each `overture-places-<cc>` source with its version and licence links:

> Places from Overture Maps Foundation (CDLA Permissive 2.0), including data © Foursquare Labs,
> Inc. (Apache 2.0)

- **Overture places theme**: [Community Data License Agreement – Permissive 2.0](https://cdla.dev/permissive-2-0/).
  §2.1 lets the data be shared as long as the agreement's text is made available, so the licence
  link travels with every answer. A customer that redistributes answers in bulk passes it on.
- **Foursquare Open Source Places** records in the theme: [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0),
  with Foursquare's [NOTICE](https://opensource.foursquare.com/places-notice-txt/).
- **AllThePlaces** records: CC0 1.0.

Licence row S48 in `docs/legal/data-licences.md` records the review.

### Foursquare NOTICE

Foursquare's NOTICE asks an API built on its places to carry the NOTICE's content in its developer
documentation, together with a notice that the data was changed. The full text is at
https://opensource.foursquare.com/places-notice-txt/ and is reproduced here as published:

<!-- Paste the full text of the Foursquare OS Places NOTICE here, unchanged, before POIs are enabled in production. -->

**Changes made by MapsHQ.** Overture transformed Foursquare's records to the Overture places schema
and conflated them with its other sources. MapsHQ then keeps only places that are open, named,
categorized and above the confidence and importance cut-offs, and leaves out those whose point is
plainly not their own. It keeps the primary name, up to
eight other names (the brand's name among them), the category, the address and the point, folds
the names for search, and reformats the address for its country. No other attribute is kept.

## Enabling them

1. Build the documents for the launch countries: `buddy maps:pois`. This reads the places theme of
   the pinned Overture release straight from the bucket (`docs/data/pipeline.md`).
2. Copy `pois.jsonl.zst` into the release directory as `pois-<shard>.jsonl.zst`, then
   `buddy maps:load` the release.
3. Raise Typesense's memory limit by the amount `docs/benchmarks/poi.md` gives for the cut-off,
   then set `MAPS_POI_ENABLED=true`.

`buddy maps:sample --pois` adds the sample area's points of interest to a local release.

Implementation: `app/Data/Pois.ts`, `app/Jobs/BuildPoisJob.ts`, `app/Commands/MapsPois.ts`,
`app/Search/poiAccess.ts`, `app/Middleware/EnsurePoiEntitlement.ts`.
