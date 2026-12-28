# Result confidence

Each address result says how exactly its point is known, in `properties.confidence`:

| Value | Meaning | Typical use |
|---|---|---|
| `rooftop` | The typed house number exists in the data, and `center` is that address's point (a building or its entrance). | Deliveries, pins at a door |
| `interpolated` | The number isn't in the data, but its position was estimated: from the same number written another way (6D for 6, `26 - 28` for 26), or from the numbers either side of it on the same street. | Close enough to route to; check before you deliver |
| `street` | No number was typed or none could be placed, so `center` is a point on the street: near the number where a house up to 12 numbers away is known (`accuracy` is `nearest`), otherwise in its middle (`centroid`). | Show the street; ask for the number |

`properties.accuracy` gives the finer detail behind it (`rooftop`, `entrance`, `parcel`, `range`,
`interpolated`, `nearest` or `centroid`), and new values may be added within `/v1`.

A degraded answer (response header `X-MapsHQ-Degraded: 1`) comes back at `street` level when house
numbers couldn't be looked up in time, rather than failing.

How complete house-number data is varies by country; [coverage](../api/coverage.md) lists each one.
