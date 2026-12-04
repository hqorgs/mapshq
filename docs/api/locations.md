# Coordinates and plus codes as queries

`GET /v1/suggest` and `GET /v1/search` accept a location as the whole query, not only an address
(#150). A coordinate pair or a plus code is located directly and never searched as text. The point
is then named after the nearest place, the same way `/v1/reverse` names a point (`reverse.md`).

## What is recognized

| Typed | Read as |
|---|---|
| `48.8584, 2.2945`, `48.8584 2.2945`, `-33.8568;151.2153` | Decimal degrees, latitude first |
| `48,8584 2,2945`, `48,8584; 2,2945` | Decimal commas, when the pair is split by a space or `;` |
| `48.8584 N, 2.2945 E`, `N 48.8584 E 2.2945`, `33.86S 151.21E` | Hemisphere letters, before or after each number |
| `48°51'30.2"N 2°17'40.2"E`, `48° 51.5' N, 2° 17.7' E` | Degrees, minutes and seconds, with ASCII or typographic marks |
| `48.8584° 2.2945°` | Degree signs with no letters |
| `8FW4V75V+8Q` | A full plus code |
| `V75V+8Q`, `V75V+8Q Paris` | A short plus code, optionally followed by a place |

The rules that keep address text from being read as a location:

- Both decimals need a fractional part, so `12, 5` and `12,5 main st` stay addresses.
- Whole numbers count as a coordinate only with hemisphere letters or degree signs.
- A short plus code needs at least four digits before the `+`.
- Contradictions are refused rather than guessed: two latitudes (`48 N, 2 N`), a minus sign with
  `S` or `W`, minutes or seconds of 60 or more, and numbers off the earth.

## Answers

Each result's `center` is the point itself, never the nearby place's center. For a plus code it is
the middle of the code's cell, and `/v1/search` also returns the cell as `bbox`. The `text` starts
with the location written out in a standard form, followed by the place:

```json
{
  "id": "mhq:point:48.858400,2.294500",
  "text": "48.85840°N 2.29450°E, Paris, Île-de-France",
  "center": { "lat": 48.8584, "lng": 2.2945 },
  "relevance": 1,
  "properties": {
    "id": "mhq:point:48.858400,2.294500",
    "name": "48.85840°N 2.29450°E",
    "type": "coordinate",
    "input_kind": "coordinate",
    "plus_code": "8FW4V75V+9R",
    "city": "Paris",
    "state": "Île-de-France",
    "country_code": "fr",
    "near": "Paris, Île-de-France",
    "near_meters": 4226,
    "source": "geonames"
  }
}
```

- `properties.type` and `input_kind` are `coordinate` or `plus_code`. `plus_code` is always the
  point's full code, whichever form was typed.
- A point more than 25 km from any place, such as the open sea, gets a result with the location
  alone: no `near`, `city` or `state`. `country_code` then comes from the country the point lies in,
  and is `null` at sea.
- Results have no `placeType` and no `confidence`. A typed location is exact by definition; it was
  not resolved from address data.
- Without hemisphere letters, a pair whose numbers both fit as a latitude is ambiguous. The typed
  order comes first with `relevance` 1, and the swapped reading comes second with 0.5. With `lat` and
  `lng`, the reading nearer that point comes first. With `countries`, readings outside them are
  dropped, unless that would leave none.
- A short plus code is a cell that repeats every 20°, 1° or 0.05°, depending on how many digits were
  dropped. It is recovered as the nearest such cell to the request's `lat`/`lng`. Without those, the
  place named after the code is used (`V75V+8Q Paris`). With neither, the answer is
  `{ "results": [] }`.

## Retrieving

The result id `mhq:point:<lat>,<lng>` carries the point to six decimals, so
`GET /v1/retrieve/{id}` answers the same result again, and closes a suggest session like any other
retrieve. Treat it as opaque, like every id.

## Billing

These queries are billed exactly like the text queries they replace: suggest calls by session, search
calls per request.

Implementation: `app/Search/Query/LocationInput.ts` (recognition), `app/Search/Query/plusCode.ts`
(Open Location Code, written from the published specification), `app/Search/location.ts`
(answers).
