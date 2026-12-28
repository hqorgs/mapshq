import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import { describe, expect, it } from 'bun:test'
import { toDocument } from '../../app/Data/Clustering'
import { LocalityPopulations } from '../../app/Data/Populations'

const place = (id: number, name: string, lat: number, lng: number, population: number, over: Partial<GeoNamesPlace> = {}): GeoNamesPlace =>
  ({ id, name, ascii: name, alternates: [], lat, lng, feature: 'PPL', country: 'DE', admin1: '00', population, timezone: 'Europe/Berlin', ...over }) as GeoNamesPlace

const PLACES = [
  place(1, 'Berlin', 52.52, 13.41, 3_426_354, { feature: 'PPLC' }),
  place(2, 'Mitte', 52.52, 13.405, 102_465),
  place(3, 'Neustadt', 49.35, 8.15, 53_000),
  place(4, 'Neustadt', 50.85, 9.12, 9_500),
  place(5, 'München', 48.137, 11.575, 1_260_391, { ascii: 'Munchen', alternates: ['Munich'] }),
  place(6, 'Leerdorf', 48.0, 11.0, 0),
  place(7, 'Paris', 52.5, 13.4, 9, { country: 'FR' }),
]

describe('locality populations (#36)', () => {
  const populations = new LocalityPopulations('de', PLACES)

  it('takes the nearest place of a name, so one Neustadt is not another', () => {
    expect(populations.of(['neustadt'], 49.36, 8.14)).toBe(53_000)
    expect(populations.of(['neustadt'], 50.86, 9.10)).toBe(9_500)
    expect(populations.of(['neustadt'], 53.5, 10.0)).toBeNull()
  })

  it('takes the largest locality a street belongs to, by any name it goes by', () => {
    expect(populations.of(['mitte', 'berlin'], 52.53, 13.40)).toBe(3_426_354)
    expect(populations.of(['munich'], 48.14, 11.58)).toBe(1_260_391)
  })

  it('knows nothing of another country\'s places or of one without a population', () => {
    expect(populations.of(['paris'], 52.5, 13.4)).toBeNull()
    expect(populations.of(['leerdorf'], 48.0, 11.0)).toBeNull()
  })

  it('hashes what it uses, the same every time', () => {
    expect(new LocalityPopulations('DE', PLACES).sha256).toBe(populations.sha256)
    expect(new LocalityPopulations('DE', PLACES.slice(1)).sha256).not.toBe(populations.sha256)
  })

  it('ranks a street in a big city above its namesake in a small town whose register lists as many addresses', () => {
    const row = (locality: string, lat: number, lon: number) => ({
      id: '1', country: 'DE', street: 'Bahnhofstraße', locality, region: null, postcode: null, localities: [locality], postal_cities: null, districts: null, regions: null, postcodes: null,
      n_addr: 40, lat, lon, min_lon: lon, min_lat: lat, max_lon: lon, max_lat: lat, locality_addresses: 9_000, source: 'overture-de-by',
    })
    const city = row('München', 48.14, 11.57)
    const town = row('Neustadt', 50.85, 9.12)
    expect(toDocument(city).importance).toBe(toDocument(town).importance)
    expect(toDocument(city, populations).importance).toBeGreaterThan(toDocument(town, populations).importance)
  })

  it('counts the people of a street\'s town, not of the city its province is called after (#274)', () => {
    const italy = new LocalityPopulations('IT', [
      place(1, 'Milano', 45.464, 9.19, 1_371_498, { country: 'IT' }),
      place(2, 'Arluno', 45.505, 8.943, 11_000, { country: 'IT' }),
    ])
    const row = (locality: string, lat: number, lon: number) => ({
      id: '1', country: 'IT', street: 'Via Giuseppe Verdi', locality, region: 'Lombardia', postcode: null, localities: [locality], postal_cities: null, districts: ['Milano'], regions: ['Lombardia'], postcodes: null,
      n_addr: 14, lat, lon, min_lon: lon, min_lat: lat, max_lon: lon, max_lat: lat, locality_addresses: 3_000, source: 'overture-it',
    })
    const city = toDocument(row('Milano', 45.467, 9.191), italy)
    const village = toDocument(row('Arluno', 45.506, 8.944), italy)
    expect(city.importance).toBeGreaterThan(village.importance)
    // Still found by the province's name.
    expect(village.locality).toEqual(['arluno', 'milano'])
  })

  it('does not put a US street in a town called after its county (#290)', () => {
    const row = (country: string, locality: string | null, districts: string[], region: string) => ({
      id: '1', country, street: 'Pennsylvania Avenue', locality, region, postcode: null, localities: locality ? [locality] : null, postal_cities: null, districts, regions: [region], postcodes: null,
      n_addr: 14, lat: 39.65, lon: -77.73, min_lon: -77.73, min_lat: 39.65, max_lon: -77.73, max_lat: 39.65, locality_addresses: 3_000, source: 'nad-us',
    })
    expect(toDocument(row('US', 'Hagerstown', ['Washington'], 'MD')).locality).toEqual(['hagerstown'])
    expect(toDocument(row('US', null, ['Washington'], 'RI')).locality).toEqual([])
    expect(toDocument(row('US', 'Washington', ['District of Columbia'], 'DC')).locality).toEqual(['washington'])
  })

  it('counts a street in a district of a city state as the city\'s (#274)', () => {
    const row = (districts: string[] | null, region: string | null) => ({
      id: '1', country: 'DE', street: 'Torstraße', locality: 'Mitte', region, postcode: null, localities: ['Mitte'], postal_cities: null, districts, regions: region ? [region] : null, postcodes: null,
      n_addr: 40, lat: 52.529, lon: 13.401, min_lon: 13.401, min_lat: 52.529, max_lon: 13.401, max_lat: 52.529, locality_addresses: 9_000, source: 'overture-de-be',
    })
    const berlin = toDocument(row(null, 'BE'), populations)
    const alone = toDocument(row(null, null), populations)
    expect(berlin.importance).toBeGreaterThan(alone.importance)
  })

  it('shows an American town by the name a place near it is known by, and finds it by both (#374)', () => {
    const utah = new LocalityPopulations('US', [
      place(8, 'Herriman', 40.514, -112.033, 55_144, { country: 'US' }),
      place(9, 'Salt Lake City', 40.761, -111.891, 199_723, { country: 'US' }),
      place(10, 'Saint George', 37.104, -113.584, 95_342, { country: 'US' }),
    ])
    const street = (locality: string, postTown: string, lat: number, lon: number): ReturnType<typeof toDocument> => toDocument({
      id: '7', country: 'US', region: 'UT', locality, street: 'Main Street', district: null, postcode: '84096', regions: ['UT'], localities: [locality], postcodes: ['84096'], post_town: postTown, capitals: false,
      lat, lon, min_lat: lat, min_lon: lon, max_lat: lat, max_lon: lon, n_addr: 5n, locality_addresses: 900n, source: 'overture-addresses',
    } as unknown as Parameters<typeof toDocument>[0], utah)
    const herriman = street('Herriman Town', 'Riverton', 40.51, -112.03)
    expect(herriman.d_locality).toBe('Herriman')
    expect(herriman.locality).toEqual(expect.arrayContaining(['herriman', 'herriman town']))
    expect(street('St George City', 'Saint George', 37.1, -113.58).d_locality).toBe('St George')
    expect(street('Salt Lake City', 'Salt Lake City', 40.76, -111.89).d_locality).toBe('Salt Lake City')
  })
})
