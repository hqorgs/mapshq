# Server-side geocoding & batch processing (#120)

Call MapsHQ from Bun, Node.js, or any backend service using a **secret key** (`mapshq_sk_*`) stored in environment variables.

## Install

```bash
bun add @mapshq/sdk
```

## Example server code

See the full runnable examples at [`examples/bun-server/index.ts`](../../examples/bun-server/index.ts) and [`examples/batch-csv/`](../../examples/batch-csv/).

```ts
import { MapsHQ } from '@mapshq/sdk'

const maps = new MapsHQ({ apiKey: process.env.MAPSHQ_SECRET_KEY! })

// Forward geocode
const found = await maps.search({ q: '1600 Pennsylvania Ave NW, Washington, DC 20500', countries: ['US'] })

// Reverse geocode
const reversed = await maps.reverse({ lat: 48.8566, lng: 2.3522 })

// Address verification
const verified = await maps.verify({
  line: '1600 Pennsylvania Ave NW',
  city: 'Washington',
  region: 'DC',
  postcode: '20500',
  country: 'US',
})
```

## Operations & billing units

| Method | Endpoint | Billing unit |
|---|---|---|
| `maps.search()` | `GET /v1/search` | 1 request |
| `maps.reverse()` | `GET /v1/reverse` | 1 request |
| `maps.verify()` | `POST /v1/verify` | 1 request |
| `maps.batch()` | `POST /v1/batch` | 1 request per input row |

Never expose secret keys (`mapshq_sk_*`) to browser bundles; use publishable keys (`mapshq_pk_*`) with origin allowlists for client-side autocomplete.
