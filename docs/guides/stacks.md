# Using MapsHQ from a Stacks app (#195)

A Stacks app geocodes through `@stacksjs/maps`, whose driver is chosen in `config/maps.ts`. MapsHQ
is one of its drivers, so switching an app to MapsHQ takes a command and a config line, and no
geocoding code.

## 1. Connect the app

```bash
./buddy hq:connect mapshq
```

Approve in the browser ([what approving does](../api/hq-connect.md)). The command writes
`MAPSHQ_KEY`, `MAPSHQ_READ_KEY`, `MAPSHQ_PROJECT_ID` and `MAPSHQ_URL` (`https://mapshq.org`) to
`.env`. The driver sends requests to `MAPSHQ_URL` + `/v1/…`. `https://api.mapshq.org` serves the
same `/v1` routes, and the driver uses it when no URL is set.

## 2. Let the key choose the driver

```ts
// config/maps.ts
import type { MapsConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

export default {
  // MapsHQ when the app is connected, the previous driver when it is not.
  driver: env.MAPS_DRIVER || (env.MAPSHQ_KEY ? 'mapshq' : 'nominatim'),
  language: 'en',
  drivers: {
    mapshq: { key: env.MAPSHQ_KEY || undefined },
    nominatim: { userAgent: 'Acme (ops@acme.example)' },
  },
} satisfies MapsConfig
```

Removing `MAPSHQ_KEY` puts the app back on its previous driver with no other change. Setting
`MAPS_DRIVER=mapshq` instead makes MapsHQ mandatory: without a key the geocoder then throws
`GeocodingConfigError` rather than falling back.

## 3. Geocode

```ts
import { Geocoder } from '@stacksjs/maps'

const results = await Geocoder.search('1600 Pennsylvania Ave NW, Washington')
const suggestions = await Geocoder.suggest('1600 penn', { sessionToken })
const place = await Geocoder.retrieve(suggestions[0].id, { sessionToken })
const verified = await Geocoder.verify({ line: '1600 Pennsylvania Ave NW', city: 'Washington', postalCode: '20500', country: 'US' })
```

| Operation | MapsHQ endpoint |
|---|---|
| `search` | `GET /v1/search` |
| `suggest` | `GET /v1/suggest` (typeahead, billed per session: pass the same `sessionToken` to the `retrieve` that ends it) |
| `retrieve` | `GET /v1/retrieve/{id}` |
| `reverse` | `GET /v1/reverse` |
| `verify` | `POST /v1/verify` |

Commerce's delivery geocoding goes through the same driver, so it uses MapsHQ too once the app is
connected. Show the driver's attribution wherever results appear (`Geocoder.resolve()` then
`.driver.attribution`).

## 4. Check it

- `./buddy hq:status` shows the app's MapsHQ usage this month.
- The project's page in the MapsHQ dashboard shows the same requests under its keys.

`tests/feature/search/stacks-driver-contract.test.ts` drives the published driver against MapsHQ's
`/v1` routes for every operation, so a change to either side that breaks the other fails CI.
