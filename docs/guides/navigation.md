# Turn-by-Turn Navigation with MapsHQ & `ts-maps`

MapsHQ `/v1/directions` returns routes directly matching `ts-maps` `Route` and `RouteStep`
contracts — including step geometry, maneuver type, street names, roundabout exits, lane
guidance (`lanes[]`), `voiceInstructions[]`, and `bannerInstructions[]` — so `TurnByTurn`
drives trips with zero response translation.

## Navigation Sessions & Reroute Billing

Pass a stable `session_token` (e.g. a UUID per trip) on `/v1/directions`:

1. The initial route request opens a navigation session and bills **1 `navigation` session** (`sessions` meter).
2. Any subsequent reroutes within the active session idle window (`30 minutes` by default) that pass the same `session_token` return `navigation_session.billed: false` and incur **no additional directions charges**.

## Example: Simulated Trip with `ts-maps` `TurnByTurn`

```ts
import { TurnByTurn } from 'ts-maps'

const sessionToken = crypto.randomUUID()

async function fetchRoute(waypoints: Array<{ lat: number, lng: number }>) {
  const res = await fetch('https://api.mapshq.org/v1/directions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-MapsHQ-Key': 'mapshq_pk_your_key',
    },
    body: JSON.stringify({
      waypoints,
      profile: 'driving',
      language: 'en-US',
      session_token: sessionToken,
    }),
  })
  const data = await res.json()
  return data.routes[0]
}

const route = await fetchRoute([
  { lat: 52.5200, lng: 13.4050 },
  { lat: 52.5163, lng: 13.3777 },
])

const nav = new TurnByTurn({
  route,
  voice: true,
  onOffRoute: async (position) => {
    // Reroute inside the same navigation session (0 extra charges)
    const updated = await fetchRoute([position, { lat: 52.5163, lng: 13.3777 }])
    nav.setRoute(updated)
  },
})

nav.start()
```
