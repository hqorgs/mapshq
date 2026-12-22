# Server-side geocoding & batch processing (#120)

Call MapsHQ from Bun, Node.js, or any backend service using a **secret key** (`mapshq_sk_*`) stored in environment variables.

## Install

```bash
bun add @mapshq/sdk
```

## Example server code

See the full runnable examples at [`examples/bun-server/index.ts`](../../examples/bun-server/index.ts) and [`examples/batch-csv/`](../../examples/batch-csv/).

```ts
import process from 'node:process'
import { createClient } from '@mapshq/sdk'

const maps = createClient({ key: process.env.MAPSHQ_SECRET_KEY, baseUrl: process.env.MAPSHQ_URL })

// An address to a point
const { results: [office] } = await maps.search({ q: '1600 Pennsylvania Ave NW, Washington, DC 20500', countries: ['US'] })
if (office) console.log(office.text, office.center.lat, office.center.lng)

// A point to an address
const { results: [nearest] } = await maps.reverse({ lat: 48.8566, lng: 2.3522 })
if (nearest) console.log(nearest.text, nearest.properties?.postcode)

// Is this address deliverable, and how is it written?
const { result, deliverability } = await maps.verify({
  line: '1600 Pennsylvania Ave NW',
  city: 'Washington',
  region: 'DC',
  postalCode: '20500',
  country: 'US',
})
console.log(deliverability.verdict, result?.line, result?.postalCode)
```

## Operations & billing units

| Method | Endpoint | Billing unit |
|---|---|---|
| `maps.search()` | `GET /v1/search` | 1 request |
| `maps.reverse()` | `GET /v1/reverse` | 1 request |
| `maps.verify()` | `POST /v1/verify` | 1 request |
| `maps.batchCreate()` | `POST /v1/batch` | 1 request per input row |

Never expose secret keys (`mapshq_sk_*`) to browser bundles; use publishable keys (`mapshq_pk_*`) with origin allowlists for client-side autocomplete.
