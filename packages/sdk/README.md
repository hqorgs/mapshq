# `@mapshq/sdk`

Official zero-dependency TypeScript client for the [MapsHQ API](https://mapshq.org).
Runs in browsers, Bun, Node.js 18+, Cloudflare Workers, and Deno.

## Install

```bash
bun add @mapshq/sdk
```

## Quickstart

```ts
import { createClient } from '@mapshq/sdk'

const maps = createClient({ key: process.env.MAPSHQ_KEY })

// 1. Address autocomplete: suggest and retrieve on one session are billed once
const session = maps.session()
const { results: [first] } = await session.suggest({ q: 'Unter den Linden 1', countries: ['DE'] })
if (first?.id) {
  const { results: [place] } = await session.retrieve(first.id)
  console.log(place.text, place.center.lat, place.center.lng, place.properties?.postcode)
}

// 2. Forward geocoding
const found = await maps.search({ q: '1600 Pennsylvania Ave NW, Washington, DC', countries: ['US'] })

// 3. Reverse geocoding
const nearby = await maps.reverse({ lat: 52.5163, lng: 13.3777 })

// 4. Points of interest (Pro and Business), by category near a point
const cafes = await maps.suggest({ q: 'cafe', categories: ['coffee'], proximity: { lat: 48.85, lng: 2.33 } })
const { categories } = await maps.categories({ language: 'de' })

// 5. Address verification (secret key)
const { result, deliverability } = await maps.verify({
  line: 'Unter den Linden 1',
  city: 'Berlin',
  postalCode: '10117',
  country: 'DE',
})

// 6. Batch geocoding (secret key)
const batch = await maps.batchCreate({ rows: [{ q: 'Berlin' }, { q: 'Munich' }] })
const status = await maps.batchStatus(batch.id)

// 7. Usage
const usage = await maps.usage()
```

With `format: 'geojson'`, `suggest`, `search`, `reverse` and `retrieve` answer a GeoJSON
`FeatureCollection`. A refused request throws a `MapsHQError` with the API's `code`, `status` and
explanation.
