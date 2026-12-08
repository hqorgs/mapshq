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

const maps = createClient({ key: process.env.MAPSHQ_KEY! })

// 1. Address autocomplete session (suggest + retrieve billed as 1 session)
const session = maps.session()
const { results } = await session.suggest({ q: 'Unter den Linden 1', countries: ['DE'] })
const { result } = await session.retrieve(results[0].id)

// 2. Forward geocoding
const search = await maps.search({ q: '1600 Pennsylvania Ave NW, Washington, DC', countries: ['US'] })

// 3. Reverse geocoding
const rev = await maps.reverse({ lat: 52.5163, lng: 13.3777 })

// 3b. Points of interest (Pro and Business): by name, or by public category near a point
const cafes = await maps.suggest({ q: 'cafe', categories: ['coffee'], proximity: { lat: 48.85, lng: 2.33 } })
const { categories } = await maps.categories({ language: 'de' })

// 4. Address verification
const verified = await maps.verify({
  street: 'Unter den Linden',
  house_number: '1',
  postcode: '10117',
  city: 'Berlin',
  country: 'DE',
})

// 5. Batch geocoding
const batch = await maps.batchCreate({ rows: [{ q: 'Berlin' }, { q: 'Munich' }] })
const status = await maps.batchStatus(batch.id)

// 6. Usage
const usage = await maps.usage()
```
