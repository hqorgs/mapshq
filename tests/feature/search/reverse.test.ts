import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import type { GeocodingResult } from '../../../app/Search/types'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { GazetteerGeocoder } from 'ts-maps/services'
import { placeDocuments } from '../../../app/Data/Places'
import { toSearchDocument } from '../../../app/Data/StreetDocument'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { testKey } from '../../fixtures/keys'

interface Body { results: GeocodingResult[], attribution: string }

const place = (id: number, name: string, lat: number, lng: number, population: number, feature = 'PPL'): GeoNamesPlace =>
  ({ id, name, ascii: name, alternates: [], lat, lng, feature, country: 'FR', admin1: '11', population, timezone: 'Europe/Paris' })

const PLACES = [
  place(2988507, 'Paris', 48.85341, 2.3488, 2_138_551, 'PPLC'),
  place(2988358, 'Boulogne-Billancourt', 48.83545, 2.24128, 121_334),
  place(2996944, 'Lyon', 45.74846, 4.84671, 522_969, 'PPLA'),
]

let auth: Record<string, string> = {}
const reverse = (query: Record<string, string>) => http.get('/v1/reverse', { query, headers: auth })
let server: ReturnType<typeof Bun.serve>

describe('GET /v1/reverse (#56)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    const index = streetIndex()
    if (!(index instanceof MemoryStreetIndex))
      throw new Error('feature tests run on the memory engine')
    const { documents } = placeDocuments(PLACES, new Map([['FR.11', 'Île-de-France']]), ['FR'], () => 'geonames-fr')
    await index.createRelease('reverse-sample')
    await index.import('reverse-sample', documents.map(toSearchDocument))
    await index.activate('reverse-sample')
    auth = (await testKey()).headers
    // ts-maps' provider talks HTTP; forward its requests to the app's router.
    server = Bun.serve({
      port: 0,
      fetch: async (req) => {
        const url = new URL(req.url)
        const res = await http.get(url.pathname, { query: Object.fromEntries(url.searchParams), headers: Object.fromEntries(req.headers) })
        return new Response(await res.text(), { status: res.status, headers: res.headers })
      },
    })
  }, 60_000)
  afterAll(() => server?.stop(true))

  it('answers the city a point is in first, place-level, without confidence', async () => {
    const res = await reverse({ lat: '48.8566', lng: '2.3522' })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-mapshq-precision')).toBe('place')
    const body = await res.json<Body>()
    expect(body.results[0]!.text).toBe('Paris, Île-de-France')
    expect(body.results[0]!.placeType).toBe('place')
    expect(body.results[0]!.properties).not.toHaveProperty('confidence')
    expect(body.results.map(r => r.text)).toEqual(['Paris, Île-de-France', 'Boulogne-Billancourt, Île-de-France'])
  })

  it('answers no results with 200 far from any place', async () => {
    const res = await reverse({ lat: '45.0', lng: '-30.0' })
    expect(res.status).toBe(200)
    expect((await res.json<Body>()).results).toEqual([])
  })

  it('honours limit', async () => {
    expect((await (await reverse({ lat: '48.8566', lng: '2.3522', limit: '1' })).json<Body>()).results.length).toBe(1)
  })

  it('refuses invalid or missing coordinates in the catalogue shape', async () => {
    for (const [query, param] of [[{ lat: '91', lng: '2' }, 'lat'], [{ lat: '48', lng: 'east' }, 'lng'], [{ lng: '2' }, 'lat']] as const) {
      const res = await reverse(query as Record<string, string>)
      expect(res.status).toBe(400)
      expect(res.headers.get('content-type')).toContain('application/problem+json')
      expect(await res.json()).toMatchObject({ code: 'invalid_parameter', param })
    }
  })

  it('works through ts-maps\' GazetteerGeocoder.reverse', async () => {
    const geocoder = new GazetteerGeocoder({ baseUrl: `http://localhost:${server.port}/v1`, headers: auth })
    const results = await geocoder.reverse({ lat: 45.76, lng: 4.84 }, { limit: 1 })
    expect(results[0]!.text).toBe('Lyon, Île-de-France')
  })
})
