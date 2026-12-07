# Address verification

`POST /v1/verify` (#141) checks a postal address against the data and answers it in its standard
form, with where it is and how sure the data is, or with `null`. It needs a secret key with the
`verify` scope and is metered as `verify_requests`, one per call. Batch jobs in `verify` mode check
every row the same way ([batch.md](batch.md)).

```bash
curl -X POST https://api.mapshq.org/v1/verify \
  -H 'X-MapsHQ-Key: mapshq_sk_...' -H 'Content-Type: application/json' \
  -d '{"line":"Friedrichstr. 12","city":"Berlin","postalCode":"10117","country":"DE"}'
```

```json
{
  "result": {
    "line": "Friedrichstraße 12",
    "city": "Berlin",
    "postalCode": "10117",
    "latitude": 52.517179,
    "longitude": 13.3889,
    "source": "de-register",
    "confidence": "rooftop",
    "country": "DE"
  },
  "attribution": "..."
}
```

The body takes `line`, `city` and `postalCode` (all required), and `region`, `country` (ISO
3166-1 alpha-2), `countries`, `bbox` and `language`. The answer is ts-maps' `VerifiedAddress`, so
`MapsHQAddressVerifier` reads it as it comes.

## How an address is checked

1. **The key.** The line is read with the country's rules: where the house number goes, its
   suffixes (`12a`, `12 bis`), units (`Apt 4`), and short street types (`St`, `Str.`, `Av.`). The
   full postcode and the street's canonical name are then looked up in the address store's key
   index, which holds every postcode and street spelling the data writes. The streets it names are
   checked against the city, and the house number is looked up on them.
2. **A search.** When the key names no street (the street is misspelt, the postcode is wrong, there
   is no `country`), the whole address is searched as `/v1/search` would. A candidate is set aside
   when it is another street, another house number or another country, or when both its postcode
   and its city disagree. One of the two wrong is what verifying corrects.

## When the answer is `null`

- Nothing in the data agrees with the address.
- **Two candidates are as good as each other.** For example, the same street name on the same
  postcode in two villages, with a city that is neither, and the number on both. Verifying is for
  storing the corrected address, and a guess between two would be worse than no answer.

## Confidence

| `confidence` | Means |
|---|---|
| `rooftop` | The data has this number on this street, at the building or its entrance |
| `interpolated` | The data has the number as a parcel point; or not the number itself, but numbers on either side on the same side of the street, close enough to place it between them |
| `street` | The street is right; the number is not in the data, or none was given. The point is the street's |

`rooftop` is only ever the data's own point for that number. A street that has the address's number
missing is `interpolated` or `street`, never `rooftop`.

The answer is the standard form to store: the street as the data writes it (`Friedrichstraße` for
`Friedrichstr.`), the number in the country's position, the postcode in its display form
(`SW1A 2AA` for `sw1a2aa`), and the city and region of the street found.

`X-MapsHQ-Degraded: 1` means the address store could not be read, so answers were street level.
