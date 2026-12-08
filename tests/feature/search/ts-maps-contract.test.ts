import type { ResultCandidate } from '../../../app/Search/format'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { placeFromResult } from 'ts-maps'
import { GazetteerGeocoder, MapsHQAddressVerifier, MapsHQAuthError, MapsHQGeocoder } from 'ts-maps/services'
import { formatResults } from '../../../app/Search/format'
import { bootContractApp, routerFetch } from '../../fixtures/contract'

/**
 * Renders formatter output through ts-maps' own provider and search code
 * (#52), AND drives ts-maps' real `MapsHQGeocoder` and `MapsHQAddressVerifier`
 * directly against MapsHQ's live `/v1` router (middleware, CORS, auth, search,
 * retrieve, reverse, verify, and typed error classes).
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
let apiKey = ''
let restore: () => Promise<void> = async () => {}

beforeAll(async () => {
  const app = await bootContractApp('contract-sample', 'ts-maps contract')
  apiKey = app.apiKey
  restore = app.restore
  server = Bun.serve({
    port: 0,
    fetch: req => (new URL(req.url).pathname === '/v1/search' ? Response.json(envelope) : new Response('not found', { status: 404 })),
  })
}, 60_000)

afterAll(async () => {
  await restore()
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

  it('MapsHQGeocoder works end-to-end against MapsHQ /v1/suggest, /v1/retrieve, /v1/search, and /v1/reverse', async () => {
    const geocoder = new MapsHQGeocoder({ apiKey, baseUrl: 'http://mapshq.test', fetch: routerFetch })
    const sessionToken = crypto.randomUUID()

    const suggestions = await geocoder.suggest('1600 pennsy', { limit: 5, sessionToken })
    expect(suggestions.length).toBeGreaterThan(0)
    expect(suggestions[0]!.id).toMatch(/^mhq:/)

    const retrieved = await geocoder.retrieve(suggestions[0]!.id, { sessionToken })
    expect(retrieved).not.toBeNull()
    expect(retrieved!.properties.housenumber).toBe('1600')
    expect(retrieved!.properties.house_number).toBe('1600')

    const searched = await geocoder.search('1600 Pennsylvania Ave NW, Washington', { limit: 3 })
    expect(searched.length).toBeGreaterThan(0)
    expect(searched[0]!.center.lat).toBeCloseTo(38.8977, 3)

    const reversed = await geocoder.reverse({ lat: 38.8977, lng: -77.0365 }, { limit: 3 })
    expect(Array.isArray(reversed)).toBe(true)
  })

  it('MapsHQAddressVerifier works end-to-end against MapsHQ POST /v1/verify and maps auth errors', async () => {
    const verifier = new MapsHQAddressVerifier({ apiKey, baseUrl: 'http://mapshq.test', fetch: routerFetch })
    const verified = await verifier.verify({
      line: '1600 Pennsylvania Ave NW',
      city: 'Washington',
      region: 'DC',
      postalCode: '20500',
      country: 'US',
    })
    expect(verified).not.toBeNull()
    expect(verified!.confidence).toBe('rooftop')
    expect(verified!.postalCode).toBe('20500')

    const badVerifier = new MapsHQAddressVerifier({ apiKey: 'mapshq_sk_invalid', baseUrl: 'http://mapshq.test', fetch: routerFetch })
    await expect(badVerifier.verify({ line: '1600 Pennsylvania Ave NW', city: 'Washington', postalCode: '20500' })).rejects.toBeInstanceOf(MapsHQAuthError)
  })

  it('answers CORS preflight on /v1 endpoints with X-MapsHQ-Key allowed and diagnostic headers exposed', async () => {
    const preflight = await routerFetch('http://mapshq.test/v1/suggest', {
      method: 'OPTIONS',
      headers: {
        'Origin': 'https://app.example.com',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'X-MapsHQ-Key',
      },
    })
    expect(preflight.status).toBeLessThan(300)
    expect(preflight.headers.get('access-control-allow-origin')).toBeTruthy()
    expect((preflight.headers.get('access-control-allow-headers') ?? '').toLowerCase()).toContain('x-mapshq-key')
  })
})
