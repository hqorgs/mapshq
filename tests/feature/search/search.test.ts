import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import type { GeocodingResult } from '../../../app/Search/types'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { GazetteerGeocoder } from 'ts-maps/services'
import { geocoderServerContract } from 'ts-maps/testing'
import { placeDocuments } from '../../../app/Data/Places'
import { toSearchDocument } from '../../../app/Data/StreetDocument'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { setAddressStore } from '../../../app/Search/runtime'
import { testKey } from '../../fixtures/keys'
import { sampleDocuments, sampleStore } from '../../fixtures/sample'

interface Body { results: GeocodingResult[] }

const PLACES: GeoNamesPlace[] = [
  { id: 4140963, name: 'Washington', ascii: 'Washington', alternates: [], lat: 38.89511, lng: -77.03637, feature: 'PPLC', country: 'US', admin1: 'DC', population: 689545, timezone: 'America/New_York' },
  { id: 2950159, name: 'Berlin', ascii: 'Berlin', alternates: [], lat: 52.52437, lng: 13.41053, feature: 'PPLC', country: 'DE', admin1: '16', population: 3426354, timezone: 'Europe/Berlin' },
]

// ts-maps' providers talk HTTP: a local server forwards to the app's router.
// Started now, since the contract registers its cases with the URL at load time.
const server = Bun.serve({
  port: 0,
  fetch: async (req) => {
    const url = new URL(req.url)
    const method = req.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete' | 'head' | 'options'
    const res = await http[method](url.pathname, { query: Object.fromEntries(url.searchParams), headers: Object.fromEntries(req.headers) })
    return new Response(await res.text(), { status: res.status, headers: res.headers })
  },
})
const base = `http://localhost:${server.port}/v1`
const auth: Record<string, string> = {}
afterAll(() => server.stop(true))

beforeAll(async () => {
  await refreshDatabase()
  const index = streetIndex()
  if (!(index instanceof MemoryStreetIndex))
    throw new Error('feature tests run on the memory engine')
  const places = placeDocuments(PLACES, new Map([['US.DC', 'District of Columbia'], ['DE.16', 'Berlin']]), ['US', 'DE'], c => `geonames-${c.toLowerCase()}`).documents
  await index.createRelease('search-sample')
  await index.import('search-sample', [...sampleDocuments(), ...places.map(toSearchDocument)])
  await index.activate('search-sample')
  setAddressStore(sampleStore())
  Object.assign(auth, (await testKey()).headers)
}, 60_000)

// Browser access (CORS for publishable keys) is #64.
geocoderServerContract(base, {
  query: 'pennsylvania avenue',
  reverse: { lat: 38.9, lng: -77.04 },
  noResultsQuery: 'zzqx vvbn',
  headers: auth,
  countries: { codes: ['US'], query: 'pennsylvania avenue' },
  cors: false,
})

describe('GET /v1/search (#55)', () => {
  it.each([
    ['1600 pennsylvania avenue nw washington', 'Pennsylvania', '1600'],
    ['hauptstrasse 12 berlin', 'Hauptstraße 12', '12'],
    ['10 downing street london', 'Downing Street', '10'],
  ])('%s returns the house-number result first, with a confidence', async (q, text, number) => {
    const body = await (await http.get('/v1/search', { query: { q }, headers: auth })).json<Body>()
    expect(body.results[0]!.text).toContain(text)
    expect(body.results[0]!.properties!.house_number).toBe(number)
    expect(body.results[0]!.properties!.confidence).toBe('rooftop')
  })

  it('matches the last word whole: a finished query does not prefix-expand', async () => {
    const typing = await (await http.get('/v1/suggest', { query: { q: 'pennsylv' }, headers: auth })).json<Body>()
    const finished = await (await http.get('/v1/search', { query: { q: 'pennsylv' }, headers: auth })).json<Body>()
    expect(typing.results.length).toBeGreaterThan(0)
    expect(finished.results.filter(r => r.text.includes('Pennsylvania')).length).toBe(0)
  })

  it('works through ts-maps\' GazetteerGeocoder with no client change', async () => {
    const results = await new GazetteerGeocoder({ baseUrl: base, headers: auth }).search('1600 pennsylvania avenue nw washington')
    expect(results[0]!.text).toContain('1600')
  })
})
