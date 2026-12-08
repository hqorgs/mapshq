# Location bias

The same text means different places in different towns. These parameters make the right one rank
first. They work the same on `suggest` and `search`.

| Parameter | Effect |
|---|---|
| `lat`, `lng` | Rank results near this point higher. Use the user's location or the map's centre. |
| `proximity=ip` | Bias towards the city of the address the request came from. |
| `countries` | Only these countries: comma-separated ISO codes such as `US,CA`, at most 10. A filter, not a bias. |
| `bbox` | Only results inside `west,south,east,north`. |
| `language` | Preferred language for names, as a BCP 47 tag such as `fr` or `de-CH`. |
| `types` | Only these kinds: `address`, `street`, `place`, `postcode`, and `poi` on plans with points of interest. |
| `limit` | How many results, 1 to 10 (default 5). |

With no `countries` and no proximity, MapsHQ uses the caller's country as a soft bias: it ranks
local results higher but never hides results from elsewhere.

Proximity is a bias, not a filter. Distances within about 3 km of each other count as equal, so a
nearby street with a much better text match still wins.

In ts-maps, pass the same options to `AddressAutocomplete`: `proximity` (a point, or a function
returning one), `countries`, `bbox`, `language`, `types` and `limit`.
