import type { ResultCandidate } from '../../../app/Search/format'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { route } from '@stacksjs/router'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { placeFromResult } from 'ts-maps'
import { GazetteerGeocoder, MapsHQAddressVerifier, MapsHQAuthError, MapsHQGeocoder } from 'ts-maps/services'
import { streetIndex } from '../../../app/Search/engine'
import { formatResults } from '../../../app/Search/format'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { setAddressStore } from '../../../app/Search/runtime'
import { featureProject } from '../../fixtures/keys'
import { activateSampleRelease } from '../../fixtures/release'
import { sampleDocuments } from '../../fixtures/sample'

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

/** Direct fetch adapter into MapsHQ's live Stacks router. */
const routerFetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const req = input instanceof Request ? input : new Request(String(input), init)
  return route.handleRequest(req)
}) as typeof fetch

let restoreRelease: () => Promise<void> = async () => {}

beforeAll(async () => {
  await refreshDatabase()
  const index = streetIndex()
  if (!(index instanceof MemoryStreetIndex))
    throw new Error('feature tests run on the memory engine')
  restoreRelease = await activateSampleRelease(index, 'contract-sample')
  const pennsylvania = sampleDocuments().find(d => d.name.includes('pennsylvania'))
  setAddressStore({
    lookupStreets: async ids => ({
      status: 'ok' as const,
      release: 'contract-sample',
      streets: ids.map(ref => ({
        id: String(ref.id),
        found: pennsylvania ? String(ref.id) === pennsylvania.id : false,
        addresses: 1,
        match: pennsylvania && String(ref.id) === pennsylvania.id && ref.houseNumber === '1600'
          ? {
              exact: [{
                number: 1600,
                suffix: '',
                houseNumber: '1600',
                latE6: 38897676,
                lngE6: -77036530,
                placement: 'rooftop' as const,
                sourceId: 0,
                source: 'us-nad',
                postcode: '20500',
                isAddress: true,
              }],
              sameNumber: [],
            }
          : { exact: [], sameNumber: [] },
      })),
    }),
  }, { id: 'contract-sample', sources: new Set(['us-nad']) })

  const project = await featureProject()
  apiKey = (await createApiKey({
    owner: { type: 'Project', id: project.projectId },
    name: 'ts-maps contract',
    kind: 'secret',
    scopes: ['geocode', 'verify', 'batch', 'tiles', 'usage:read'],
  })).plaintext

  // Ensure Stacks's route registry is booted before driving `route.handleRequest` directly.
  await http.get('/v1/attribution')
  server = Bun.serve({
    port: 0,
    fetch: req => (new URL(req.url).pathname === '/v1/search' ? Response.json(envelope) : new Response('not found', { status: 404 })),
  })
}, 60_000)

afterAll(async () => {
  await restoreRelease()
  setAddressStore(null, null)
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
