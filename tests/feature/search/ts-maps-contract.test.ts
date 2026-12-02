import type { ResultCandidate } from '../../../app/Search/format'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { placeFromResult } from 'ts-maps'
import { GazetteerGeocoder } from 'ts-maps/services'
import { formatResults } from '../../../app/Search/format'

/**
 * Renders formatter output through ts-maps' own provider and search code
 * (#52): the Gazetteer wire contract that `/v1/search` serves, and the
 * search engine's mapping from a result to a place in `SearchControl`.
 */

const CANDIDATES: ResultCandidate[] = [
  {
    document: {
      id: '1',
      kind: 'street',
      name: 'pennsylvania ave nw',
      locality: ['washington'],
      region: ['dc'],
      country: 'US',
      location: { lat: 38.8977, lng: -77.0365 },
      importance: 5,
      display: { street: 'Pennsylvania Avenue NW', locality: 'Washington', region: 'DC', postcode: '20500' },
    },
    id: 'mhq:street:1:1600',
    houseNumber: '1600',
    location: { lat: 38.8977, lng: -77.0365 },
    bbox: [-77.0368, 38.8975, -77.0362, 38.8979],
    confidence: 'rooftop',
    accuracy: 'rooftop',
    source: 'us-nad',
    relevance: 0.97,
  },
  {
    document: {
      id: '2',
      kind: 'street',
      name: 'haupt str',
      locality: ['berlin'],
      country: 'DE',
      location: { lat: 52.52, lng: 13.4 },
      importance: 3,
      display: { street: 'Hauptstraße', locality: 'Berlin', postcode: '10115' },
    },
    source: 'overture-de',
    relevance: 0.8,
  },
]

const envelope = formatResults(CANDIDATES, 'Contains data from Overture Maps Foundation')
let server: ReturnType<typeof Bun.serve>

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch: req => (new URL(req.url).pathname === '/v1/search' ? Response.json(envelope) : new Response('not found', { status: 404 })),
  })
})

afterAll(() => {
  server.stop(true)
})

describe('ts-maps contract', () => {
  it('GazetteerGeocoder returns the formatter results unmodified', async () => {
    const geocoder = new GazetteerGeocoder({ baseUrl: `http://localhost:${server.port}/v1` })
    const results = await geocoder.search('1600 pennsy', { limit: 5 })
    expect(results).toEqual(JSON.parse(JSON.stringify(envelope.results)))
  })

  it('the search engine shows street, house number and city from the provided keys', () => {
    const [us, de] = envelope.results.map((result, i) => placeFromResult(result, i))
    expect(us!.address).toBe('1600 Pennsylvania Avenue NW, Washington')
    expect(us!.name).toBe('1600 Pennsylvania Avenue NW')
    expect(us!.kind).toBe('address')
    expect(us!.center).toEqual({ lat: 38.8977, lng: -77.0365 })
    expect(de!.address).toBe('Hauptstraße, Berlin')
    expect(de!.name).toBe('Hauptstraße')
    expect(de!.kind).toBe('street')
  })
})
