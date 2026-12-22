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
