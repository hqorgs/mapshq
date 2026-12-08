# Turn-by-turn navigation

`POST /v1/directions` answers with ts-maps `Route` objects: step geometry, maneuver type and modifier, street names, roundabout exits, lane guidance (`lanes`), and `voiceInstructions` and `bannerInstructions` where the engine provides them. ts-maps' `TurnByTurn` drives a trip from them directly, with spoken prompts, a follow camera and rerouting, through `MapsHQDirections`.

## A trip with `TurnByTurn`

```ts
import { TurnByTurn } from 'ts-maps'
import { MapsHQDirections } from 'ts-maps/services'

const nav = new TurnByTurn(map, {
  directions: new MapsHQDirections({ apiKey: 'mapshq_pk_…' }),
  profile: 'driving',
})

// Routes from here to there, drawn on the map with a card and a Go button.
await nav.preview({ lat: 52.5200, lng: 13.4050 }, { lat: 52.5163, lng: 13.3777 })

// Guidance: banner, voice, follow camera, and a new route after a few seconds off this one.
nav.start()

nav.on('reroute', () => console.log('rerouting'))
nav.on('arrive', () => nav.stop())
```

To try it at a desk, pass `simulate: true`: `TurnByTurn` then drives along the route instead of following the device's position.

## How a trip is billed

Directions requests that share a `session_token` are one navigation session. The first opens it and counts once against the `navigation` meter, billed as a session. Every later request with the same token is free, however many times the driver is rerouted. The session ends 30 minutes after its last request, and the token's next request opens a new one. A request without a token is billed as one directions request.

`TurnByTurn` makes a token for each trip when it previews the routes, and sends it with every reroute until `stop()`. This needs a ts-maps release later than 0.5.21; earlier releases send no token, so each reroute counts as a request.

The answer says how it was counted:

```json
{
  "routes": [{ "distance": 2140, "duration": 312, "geometry": [], "steps": [] }],
  "navigation_session": { "session_token": "6f0c…", "reroute_count": 2, "billed": false }
}
```

The session lives in the shared cache, so a reroute counts as part of the trip whichever API server answers it, even after a restart. Two teams never share a session, even with the same token.

## Without ts-maps

Send the token yourself: a random string of 8 to 128 characters, new for each trip.

```ts
const sessionToken = crypto.randomUUID()

async function route(from: { lat: number, lng: number }, to: { lat: number, lng: number }) {
  const response = await fetch('https://api.mapshq.org/v1/directions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-MapsHQ-Key': 'mapshq_pk_…' },
    body: JSON.stringify({ waypoints: [from, to], profile: 'driving', session_token: sessionToken }),
  })
  const { routes } = await response.json()
  return routes[0]
}
```

`tests/feature/navigation.test.ts` drives a trip like this on every run, nightly included: it starts a trip, reroutes three times, arrives, and checks that exactly one navigation session was billed.
