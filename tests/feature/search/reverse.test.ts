import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import type { StreetDocument } from '../../../app/Search/StreetIndex'
import type { GeocodingResult } from '../../../app/Search/types'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { GazetteerGeocoder } from 'ts-maps/services'
import { placeDocuments } from '../../../app/Data/Places'
import { toSearchDocument } from '../../../app/Data/StreetDocument'
import { AddressStore } from '../../../app/Search/AddressStore'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { setAddressStore } from '../../../app/Search/runtime'
import { buildAddressStore } from '../../../app/Search/tier2/build'
import { latLngToTile, tileOriginE6 } from '../../../app/Search/tier2/CellReader'
import { fromDegrees } from '../../../app/Search/tier2/codec'
import { testKey } from '../../fixtures/keys'

interface Body { results: GeocodingResult[], attribution: string }

const place = (id: number, name: string, lat: number, lng: number, population: number, feature = 'PPL'): GeoNamesPlace =>
  ({ id, name, ascii: name, alternates: [], lat, lng, feature, country: 'FR', admin1: '11', population, timezone: 'Europe/Paris' })

const PLACES = [
  place(2988507, 'Paris', 48.85341, 2.3488, 2_138_551, 'PPLC'),
  place(2988358, 'Boulogne-Billancourt', 48.83545, 2.24128, 121_334),
  place(2996944, 'Lyon', 45.74846, 4.84671, 522_969, 'PPLA'),
]

// Pick a point straddling a zoom-16 tile edge near Paris for the cell-edge test.
const edgeTile = latLngToTile(48.8705, 2.3168)
const eastEdge = tileOriginE6(edgeTile.x + 1, edgeTile.y)
const edgeLng = eastEdge.lngE6 / 1e6
const edgeLat = eastEdge.latE6 / 1e6 + 0.001

const STREET_RIVOLI: StreetDocument = {
  id: '6871826377820123061',
  kind: 'street',
  name: 'rue de rivoli',
  locality: ['paris'],
  region: ['ile de france'],
  postcodes: ['75001'],
  country: 'FR',
  location: { lat: 48.8606, lng: 2.3376 },
  importance: 1000,
  display: { street: 'Rue de Rivoli', locality: 'Paris', region: 'Île-de-France', postcode: '75001' },
  source: 'ban',
}

const STREET_EDGE: StreetDocument = {
  id: '7830800361705393129',
  kind: 'street',
  name: 'rue du faubourg saint honore',
  locality: ['paris'],
  region: ['ile de france'],
  postcodes: ['75008'],
  country: 'FR',
  location: { lat: edgeLat, lng: edgeLng + 0.00006 },
  importance: 900,
  display: { street: 'Rue du Faubourg Saint-Honoré', locality: 'Paris', region: 'Île-de-France', postcode: '75008' },
  source: 'ban',
}

const STREET_ONLY: StreetDocument = {
  id: '1942285501756987158',
  kind: 'street',
  name: 'quai des tuileries',
  locality: ['paris'],
  region: ['ile de france'],
  postcodes: ['75001'],
  country: 'FR',
  location: { lat: 48.8625, lng: 2.3260 },
  importance: 500,
  display: { street: 'Quai des Tuileries', locality: 'Paris', region: 'Île-de-France', postcode: '75001' },
  source: 'ban',
}

/** A British street: the country has no open house numbers, so nothing but its own points says where it is. */
const DOWNING: StreetDocument = {
  id: '5500574983276392794',
  kind: 'street',
  name: 'downing st',
  locality: ['city of westminster'],
  region: ['london'],
  postcodes: ['sw1a'],
  country: 'GB',
  location: { lat: 51.503196, lng: -0.127032 },
  importance: 194_494,
  display: { street: 'Downing Street', locality: 'City of Westminster', region: 'London', postcode: 'SW1A' },
  source: 'os-open-names-gb',
}
/** Busier streets of the same half-degree cell, all farther away: more than an engine looks through. */
const LONDON: StreetDocument[] = Array.from({ length: 300 }, (_, i) => ({
  ...DOWNING,
  id: String(5_600_000_000_000_000_000n + BigInt(i)),
  name: `busy st ${i}`,
  location: { lat: 51.52 + i / 10_000, lng: -0.1 },
  importance: 600_000 + i,
  display: { ...DOWNING.display!, street: `Busy Street ${i}` },
}))

let auth: Record<string, string> = {}
const reverse = (query: Record<string, string>) => http.get('/v1/reverse', { query, headers: auth })
let server: ReturnType<typeof Bun.serve>
let store: AddressStore
const tmp = mkdtempSync(join(tmpdir(), 'mapshq-reverse-feature-'))

describe('GET /v1/reverse (#140, #56)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    const index = streetIndex()
    if (!(index instanceof MemoryStreetIndex))
      throw new Error('feature tests run on the memory engine')
    const { documents } = placeDocuments(PLACES, new Map([['FR.11', 'Île-de-France']]), ['FR'], () => 'geonames-fr')
    await index.createRelease('reverse-sample')
    await index.import('reverse-sample', [
      ...documents.map(toSearchDocument),
      STREET_RIVOLI,
      STREET_EDGE,
      STREET_ONLY,
      DOWNING,
      ...LONDON,
    ])
    await index.activate('reverse-sample')

    // Build a real Tier 2 store with zoom-16 quadkey cells and mount it on the worker pool.
    await buildAddressStore([
      {
        id: BigInt(STREET_RIVOLI.id),
        addresses: [
          { houseNumber: '10', latE6: fromDegrees(48.86061), lngE6: fromDegrees(2.33761), postcode: '75001', source: 'ban', placement: 'rooftop', street: 'Rue de Rivoli' },
          { houseNumber: '12', latE6: fromDegrees(48.86075), lngE6: fromDegrees(2.33795), postcode: '75001', source: 'ban', placement: 'parcel', street: 'Rue de Rivoli' },
          // A building the register knows by its flats alone, and one it knows by itself too.
          ...['1º Dto', '1º Esq'].map(unit => ({ houseNumber: '140', unit, latE6: fromDegrees(48.8574), lngE6: fromDegrees(2.3561), postcode: '75001', source: 'ban', placement: 'rooftop' as const, street: 'Rue de Rivoli' })),
          { houseNumber: '142', latE6: fromDegrees(48.8574), lngE6: fromDegrees(2.3565), postcode: '75001', source: 'ban', placement: 'rooftop', street: 'Rue de Rivoli' },
          { houseNumber: '142', unit: 'A', latE6: fromDegrees(48.8574), lngE6: fromDegrees(2.3565), postcode: '75001', source: 'ban', placement: 'rooftop', street: 'Rue de Rivoli' },
        ],
      },
      {
        id: BigInt(STREET_EDGE.id),
        addresses: [
          { houseNumber: '55', latE6: fromDegrees(edgeLat), lngE6: fromDegrees(edgeLng + 0.00006), postcode: '75008', source: 'ban', placement: 'rooftop', street: 'Rue du Faubourg Saint-Honoré' },
        ],
      },
    ], { outDir: tmp, shard: 'fr', release: 'reverse-sample' })
    const british = await buildAddressStore([], {
      outDir: tmp,
      shard: 'gb',
      release: 'reverse-sample',
      streetPoints: [...LONDON, DOWNING].map(s => ({ id: BigInt(s.id), latE6: fromDegrees(s.location.lat), lngE6: fromDegrees(s.location.lng) })),
    })
    expect(british.manifest.streetCells).toBeGreaterThan(1)

    store = await AddressStore.open({ path: tmp, workers: 1 })
    setAddressStore(store, { id: 'reverse-sample', sources: new Set(['ban', 'geonames-fr']) })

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

  afterAll(async () => {
    server?.stop(true)
    setAddressStore(null, null)
    await store?.close()
    rmSync(tmp, { recursive: true, force: true })
  })

  it('returns the exact address with rooftop confidence from Tier 2 quadkey cells', async () => {
    const res = await reverse({ lat: '48.86061', lng: '2.33761' })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-mapshq-precision')).toBe('address')
    const body = await res.json<Body>()
    expect(body.results.length).toBeGreaterThanOrEqual(1)
    const first = body.results[0]!
    expect(first.placeType).toBe('address')
    expect(first.properties.house_number).toBe('10')
    expect(first.properties.housenumber).toBe('10')
    expect(first.properties.street).toBe('Rue de Rivoli')
    expect(first.properties.postcode).toBe('75001')
    expect(first.properties.city).toBe('Paris')
    expect(first.properties.confidence).toBe('rooftop')
    expect(first.properties.accuracy).toBe('rooftop')
    expect(first.id).toBe('mhq:address:6871826377820123061:10')
    // Second result is 12 Rue de Rivoli (~29 m away) with parcel -> interpolated confidence.
    expect(body.results[1]!.properties.house_number).toBe('12')
    expect(body.results[1]!.properties.confidence).toBe('interpolated')
  })

  it('answers a building without one of its flats, under an id that finds it again (#450)', async () => {
    const { results } = await (await reverse({ lat: '48.8574', lng: '2.3561' })).json<Body>()
    expect(results.map(r => r.properties.house_number)).toEqual(['140', '142'])
    expect(results.map(r => r.id)).toEqual(['mhq:address:6871826377820123061:140', 'mhq:address:6871826377820123061:142'])
    expect(results[0]!.text).toBe('140 Rue de Rivoli, 75001 Paris')
    expect(results.map(r => r.properties.unit ?? null)).toEqual([null, null])
    const again = await http.get(`/v1/retrieve/${encodeURIComponent(results[0]!.id!)}`, { headers: auth })
    expect(again.status).toBe(200)
    expect(await again.text()).toContain('"house_number":"140"')
  })

  it('resolves an address across a zoom-16 tile boundary', async () => {
    // Point is ~5 m west of the tile edge; address 55 is ~4 m east of the tile edge.
    const res = await reverse({ lat: edgeLat.toFixed(6), lng: (edgeLng - 0.00007).toFixed(6) })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-mapshq-precision')).toBe('address')
    const body = await res.json<Body>()
    expect(body.results[0]!.properties.house_number).toBe('55')
    expect(body.results[0]!.properties.street).toBe('Rue du Faubourg Saint-Honoré')
    expect(body.results[0]!.properties.confidence).toBe('rooftop')
  })

  it('names the street of the nearest address when only that address is near (#240)', async () => {
    // About 110 m north of 12 Rue de Rivoli: past the 75 m address radius, inside the 250 m street one.
    const res = await reverse({ lat: '48.86175', lng: '2.33795', types: 'address,street' })
    expect(res.headers.get('x-mapshq-precision')).toBe('street')
    const { results } = await res.json<Body>()
    expect(results.map(r => r.properties.street)).toEqual(['Rue de Rivoli'])
    expect(results[0]!.properties.confidence).toBe('street')
    expect(res.headers.get('x-mapshq-degraded')).toBeNull()
  })

  it('finds that street even when the index offers no street near the point, as Typesense does in a dense city', async () => {
    const index = streetIndex()
    const nearest = index.nearest
    index.nearest = async () => []
    try {
      const res = await reverse({ lat: '48.86175', lng: '2.33795', types: 'street' })
      expect((await res.json<Body>()).results.map(r => r.properties.street)).toEqual(['Rue de Rivoli'])
    }
    finally {
      index.nearest = nearest
    }
  })

  it('finds the street next to the point where a country has no house numbers, without asking the engine (#275)', async () => {
    const index = streetIndex() as { nearest: typeof MemoryStreetIndex.prototype.nearest }
    const nearest = index.nearest
    const asked: unknown[] = []
    index.nearest = async (query) => {
      asked.push(query.kinds)
      return []
    }
    try {
      for (const query of [{}, { types: 'street' }, { types: 'street', limit: '10' }]) {
        const res = await reverse({ lat: '51.5033', lng: '-0.1270', ...query })
        expect(res.headers.get('x-mapshq-precision')).toBe('street')
        expect((await res.json<Body>()).results.map(r => r.properties.street)).toEqual(['Downing Street'])
      }
      expect(asked).toEqual([])
    }
    finally {
      index.nearest = nearest
    }
  })

  it('says so when the address store cannot be read, and still answers', async () => {
    const lookup = store.lookupReverseCells
    store.lookupReverseCells = async () => ({ status: 'unavailable', reason: 'timeout' })
    try {
      const res = await reverse({ lat: '48.86061', lng: '2.33761' })
      expect(res.headers.get('x-mapshq-degraded')).toBe('1')
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect((await res.json<Body>()).results[0]!.properties.street).toBe('Rue de Rivoli')
    }
    finally {
      store.lookupReverseCells = lookup
    }
  })

  it('falls back to nearest street centroid when no address is within radius', async () => {
    const res = await reverse({ lat: '48.86255', lng: '2.32605' })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-mapshq-precision')).toBe('street')
    const body = await res.json<Body>()
    expect(body.results[0]!.placeType).toBe('address')
    expect(body.results[0]!.properties.street).toBe('Quai des Tuileries')
    expect(body.results[0]!.properties.house_number).toBeNull()
    expect(body.results[0]!.properties.confidence).toBe('street')
  })

  it('falls back to nearest place when neither address nor street is near', async () => {
    const res = await reverse({ lat: '48.8566', lng: '2.3522' })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-mapshq-precision')).toBe('place')
    const body = await res.json<Body>()
    expect(body.results[0]!.text).toBe('Paris, Île-de-France')
    expect(body.results[0]!.placeType).toBe('place')
    expect(body.results[0]!.properties).not.toHaveProperty('confidence')
    expect(body.results.map(r => r.text)).toEqual(['Paris, Île-de-France', 'Boulogne-Billancourt, Île-de-France'])
  })

  it('honours types and radius parameters and refuses invalid radius', async () => {
    // Explicit types=place skips the nearby address and street.
    const placeOnly = await reverse({ lat: '48.86061', lng: '2.33761', types: 'place' })
    expect(placeOnly.status).toBe(200)
    expect(placeOnly.headers.get('x-mapshq-precision')).toBe('place')
    expect((await placeOnly.json<Body>()).results[0]!.placeType).toBe('place')

    // Point 120 m from 10 Rue de Rivoli: default 75 m misses the address, radius=200 finds it.
    const farLat = '48.85955'
    const farLng = '2.33761'
    const defaultRes = await reverse({ lat: farLat, lng: farLng })
    expect(defaultRes.headers.get('x-mapshq-precision')).not.toBe('address')
    const wideRes = await reverse({ lat: farLat, lng: farLng, radius: '200' })
    expect(wideRes.status).toBe(200)
    expect(wideRes.headers.get('x-mapshq-precision')).toBe('address')
    expect((await wideRes.json<Body>()).results[0]!.properties.house_number).toBe('10')

    // Invalid radius refused as invalid_parameter.
    for (const bad of ['0', '-10', '1001', 'abc']) {
      const res = await reverse({ lat: '48.86061', lng: '2.33761', radius: bad })
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ code: 'invalid_parameter', param: 'radius' })
    }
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

  it('works through ts-maps\' GazetteerGeocoder.reverse for both addresses and places', async () => {
    const geocoder = new GazetteerGeocoder({ baseUrl: `http://localhost:${server.port}/v1`, headers: auth })
    const addrResults = await geocoder.reverse({ lat: 48.86061, lng: 2.33761 }, { limit: 1 })
    expect(addrResults[0]!.placeType).toBe('address')
    expect(addrResults[0]!.properties?.housenumber).toBe('10')

    const placeResults = await geocoder.reverse({ lat: 45.76, lng: 4.84 }, { limit: 1 })
    expect(placeResults[0]!.text).toBe('Lyon, Île-de-France')
  })
})
