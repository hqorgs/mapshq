import type { GeoParams } from '../../../app/Search/params'
import { beforeAll, describe, expect, it } from 'bun:test'
import { toPoiDocument } from '../../../app/Data/Pois'
import { toSearchDocument } from '../../../app/Data/StreetDocument'
import { decodeFeatureId, encodeFeatureId } from '../../../app/Search/FeatureId'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { parseGeoParams } from '../../../app/Search/params'
import { reverse } from '../../../app/Search/reverse'
import { DEFAULT_SUGGEST_CONFIG, kindsFor, suggest } from '../../../app/Search/suggest'
import { ApiError } from '../../../app/Support/ApiError'
import { POIS } from '../../fixtures/pois'
import { sampleDocuments, sampleStore } from '../../fixtures/sample'

let index: MemoryStreetIndex
const attribution = (sources: readonly string[]): string => sources.length ? `Data: ${[...sources].sort().join(', ')}` : ''
const params = (extra: Partial<GeoParams> = {}): GeoParams => ({ limit: 5, ...extra })
const CONFIG = { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 2000, poi: true }

beforeAll(async () => {
  index = new MemoryStreetIndex()
  await index.createRelease('sample')
  await index.import('sample', [...sampleDocuments(), ...POIS.map(toSearchDocument)])
  await index.activate('sample')
})

const run = (q: string, extra: Partial<GeoParams> = {}, config = CONFIG) =>
  suggest({ q, params: params(extra) }, { index, store: sampleStore(), attribution }, config)

describe('points of interest in search (#145)', () => {
  it('finds a place by name with types=poi, with its category, address, id and credit', async () => {
    const { body } = await run('louvre', { types: ['poi'] })
    const top = body.results[0]!
    expect(top.placeType).toBe('poi')
    expect(top.text).toBe('Musée du Louvre, Rue de Rivoli, 75001 Paris')
    expect(top.properties).toMatchObject({ name: 'Musée du Louvre', type: 'museum', category: 'museum', street: 'Rue de Rivoli', postcode: '75001', city: 'Paris', country_code: 'fr', accuracy: 'centroid', source: 'overture-places-fr' })
    expect(top.properties!.confidence).toBeUndefined()
    expect(top.id).toBe(encodeFeatureId({ kind: 'poi', id: POIS[0]!.id }))
    expect(body.results.every(r => r.placeType === 'poi')).toBe(true)
    expect(body.attribution).toBe('Data: overture-places-fr')
  })

  it('answers to a name in another language and shows the house number of the address', async () => {
    expect((await run('louvre museum', { types: ['poi'] })).body.results[0]!.properties!.name).toBe('Musée du Louvre')
    const flore = (await run('cafe de flore', { types: ['poi'] })).body.results[0]!
    expect(flore.text).toBe('Café de Flore, 172 Boulevard Saint-Germain, 75006 Paris')
    expect(flore.properties).toMatchObject({ house_number: '172', housenumber: '172', category: 'cafe' })
  })

  it('puts the nearer of two places with the same name first when there is a proximity point', async () => {
    const lyon = (await run('cafe de flore', { types: ['poi'], proximity: { lat: 45.76, lng: 4.83 } })).body.results
    expect(lyon.map(r => r.properties!.city)).toEqual(['Lyon', 'Paris'])
    const paris = (await run('cafe de flore', { types: ['poi'], proximity: { lat: 48.85, lng: 2.33 } })).body.results
    expect(paris.map(r => r.properties!.city)).toEqual(['Paris', 'Lyon'])
  })

  it('leaves points of interest out of a request without types, and finds them when every type is named', async () => {
    const plain = await run('louvre')
    expect(plain.body.results.some(r => r.placeType === 'poi')).toBe(false)
    const included = await run('louvre', { types: ['address', 'street', 'place', 'postcode', 'poi'] })
    expect(included.body.results.some(r => r.placeType === 'poi')).toBe(true)
    // Addresses still answer as before.
    expect((await run('1600 pennsy')).body.results[0]!.properties!.house_number).toBe('1600')
  })

  it('maps types to kinds, opting points of interest in only when asked', () => {
    expect(kindsFor(undefined)).toBeUndefined()
    expect(kindsFor(undefined, { poi: true })).toEqual(['street', 'place', 'district', 'region', 'country', 'postcode'])
    expect(kindsFor(['address', 'street', 'poi'], { poi: true })).toEqual(['street', 'poi'])
  })

  it('accepts types=poi only where the release serves points of interest', () => {
    const options = { covered: ['FR'], maxCountries: 5, maxLimit: 10, defaultLimit: 5 }
    const get = (name: string): string | undefined => (name === 'types' ? 'poi,address' : undefined)
    expect(parseGeoParams(get, { ...options, poi: true }).types).toEqual(['poi', 'address'])
    const refused = (() => {
      try {
        parseGeoParams(get, options)
      }
      catch (error) {
        return error
      }
    })()
    expect(refused).toBeInstanceOf(ApiError)
    expect((refused as ApiError).message).toBe('types must be a subset of address,street,place,district,region,country,postcode')
  })

  it('reverse geocodes to the nearest points of interest when types names them, and never otherwise', async () => {
    const deps = { index, store: null, attribution }
    const near = await reverse({ lat: 48.8607, lng: 2.3378 }, 2, deps, { maxMeters: 25_000, types: ['poi'] })
    expect(near.precision).toBe('poi')
    expect(near.results.map(r => r.properties!.name)).toEqual(['Musée du Louvre', 'Louvre Rivoli'])
    expect(near.results[0]!.id).toBe(encodeFeatureId({ kind: 'poi', id: POIS[0]!.id }))
    const far = await reverse({ lat: 40.0, lng: -100.0 }, 2, deps, { maxMeters: 25_000, types: ['poi'] })
    expect(far).toMatchObject({ precision: 'poi', results: [] })
    const plain = await reverse({ lat: 48.8607, lng: 2.3378 }, 5, deps, { maxMeters: 25_000 })
    expect(plain.results.some(r => r.placeType === 'poi')).toBe(false)
  })

  it('gives a point of interest a feature id that round-trips', () => {
    const id = encodeFeatureId({ kind: 'poi', id: POIS[1]!.id })
    expect(id).toBe(`mhq:poi:${POIS[1]!.id}`)
    expect(decodeFeatureId(id)).toEqual({ kind: 'poi', id: POIS[1]!.id })
  })

  it('formats Canadian POIs from dashed business lines with clean house numbers and street names (#426)', async () => {
    const docs = [
      toPoiDocument({
        id: 'ca-poi-brochu',
        name: 'Boulangerie Brochu',
        alt_names: [],
        brand: null,
        category: 'bakery',
        path: ['food_and_drink', 'bakery'],
        confidence: 0.95,
        sources: 2,
        street_line: '201-391 av Brochu',
        locality: 'Sept-Iles',
        region: 'QC',
        postcode: 'G4R 2W9',
        country: 'CA',
        lat: 50.21,
        lng: -66.38,
      }, 'CA')!,
      toPoiDocument({
        id: 'ca-poi-calgary',
        name: 'Tenth Street Coffee',
        alt_names: [],
        brand: null,
        category: 'cafe',
        path: ['food_and_drink', 'cafe'],
        confidence: 0.95,
        sources: 2,
        street_line: '618 - 10 Street',
        locality: 'Calgary',
        region: 'AB',
        postcode: 'T2N 1W5',
        country: 'CA',
        lat: 51.05,
        lng: -114.08,
      }, 'CA')!,
    ]
    const caIndex = new MemoryStreetIndex()
    await caIndex.createRelease('ca-pois')
    await caIndex.import('ca-pois', docs.map(toSearchDocument))
    await caIndex.activate('ca-pois')

    const brochu = (await suggest({ q: 'boulangerie brochu', params: params({ types: ['poi'], countries: ['CA'] }) }, { index: caIndex, store: null, attribution }, CONFIG)).body.results[0]!
    expect(brochu.properties).toMatchObject({ house_number: '391', street: 'av Brochu', city: 'Sept-Iles', country_code: 'ca' })

    const calgary = (await suggest({ q: 'tenth street coffee', params: params({ types: ['poi'], countries: ['CA'] }) }, { index: caIndex, store: null, attribution }, CONFIG)).body.results[0]!
    expect(calgary.properties).toMatchObject({ house_number: '618', street: '10 Street', city: 'Calgary', country_code: 'ca' })
  })
})
