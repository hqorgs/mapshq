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
})
