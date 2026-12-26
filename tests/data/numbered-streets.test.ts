import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import type { DocumentRow } from '../../app/Data/Clustering'
import type { StreetIndex } from '../../app/Search/StreetIndex'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { toDocument } from '../../app/Data/Clustering'
import { toPlaceDocument } from '../../app/Data/Places'
import { toSearchDocument } from '../../app/Data/StreetDocument'
import { canonicalStreet } from '../../app/Search/CountryProfile'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { numberedForms, ordinalOf, writtenNumber } from '../../app/Search/numberedStreets'
import { profileFor } from '../../app/Search/profiles'
import { SqliteStreetIndex } from '../../app/Search/SqliteStreetIndex'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../app/Search/suggest'
import { verifyKeyOf, verifyKeysOf } from '../../app/Search/tier2/verifyKey'

const forms = (street: string, country = 'US'): string[] => {
  const profile = profileFor(country)!
  return numberedForms(canonicalStreet(street, profile).name, profile)
}

describe('numbered streets (#239)', () => {
  it('writes ordinals as people do', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111, 112, 123].map(ordinalOf)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st', '111th', '112th', '123rd'])
  })

  it('gives every spelling of a street\'s number, whichever one the register writes', () => {
    expect(forms('5 Avenue')).toEqual(['5th ave', 'fifth ave'])
    expect(forms('5th Avenue')).toEqual(['5 ave', 'fifth ave'])
    expect(forms('Fifth Avenue')).toEqual(['5 ave', '5th ave'])
    expect(forms('West 34 Street')).toHaveLength(1)
    expect(forms('West 34 Street')[0]).toEndWith('34th st')
    expect(forms('5 AV SW', 'CA')[0]).toContain('5th ave')
  })

  it('leaves names alone that are numbered another way, or in another language', () => {
    for (const street of ['Highway 5', 'US Highway 1', 'County Road 12', '5 Mile Road', 'Avenue 5', 'Main Street', '5rd Avenue', 'Second Hand Lane', '1600 Avenue'])
      expect(forms(street)).toEqual([])
    expect(forms('5. Straße', 'DE')).toEqual([])
  })

  it('finds the streets of New York\'s named grids by either spelling', () => {
    expect(forms('Beach 116 Street')).toEqual(['beach 116th st'])
    expect(forms('Brighton 5th Street')).toEqual(['brighton 5 st', 'brighton fifth st'])
    for (const street of ['Bay Street', 'Beach Fifth Street', 'Lot 5 Lane'])
      expect(forms(street)).toEqual([])
  })

  it('shows a number as people write it where the register writes them all bare', () => {
    const shown = (street: string, region = 'NY', country = 'US'): string => writtenNumber(street, country, region, profileFor(country))
    expect(['5 Avenue', 'West 34 Street', 'EAST 2 STREET', 'Beach 116 Street', '72 Road'].map(street => shown(street))).toEqual(['5th Avenue', 'West 34th Street', 'EAST 2nd STREET', 'Beach 116th Street', '72nd Road'])
    for (const street of ['Highway 5', '5 Mile Road', 'Avenue 5', '5th Avenue', 'Main Street', 'Bay Street', ''])
      expect(shown(street)).toBe(street)
    expect([shown('24 Road', 'CO'), shown('5 Avenue SW', 'AB', 'CA')]).toEqual(['24 Road', '5 Avenue SW'])
  })

  it('files an address for verification under each spelling', () => {
    const keys = verifyKeysOf('US', '10001', '5 Avenue')
    for (const asked of ['5 Ave', '5th Ave', 'Fifth Avenue'])
      expect(keys).toContainEqual(verifyKeyOf('US', '10001', asked)!)
    expect(verifyKeysOf('US', '10001', 'Broadway')).toEqual([verifyKeyOf('US', '10001', 'Broadway')!])
    expect(verifyKeysOf('US', '', '5 Avenue')).toEqual([])
  })
})

const street = (id: string, name: string, city: string, region: string, postcode: string, lat: number, lon: number, over: Partial<DocumentRow> = {}): DocumentRow => ({
  id, country: 'US', street: name, locality: city, region, postcode, localities: [city], postal_cities: null, districts: null, regions: [region], postcodes: [postcode],
  n_addr: 400, lat, lon, min_lon: lon, min_lat: lat, max_lon: lon, max_lat: lat, locality_addresses: 20_000, source: 'nad-us', ...over,
}) as DocumentRow

// New York City's rows name no city: it comes from the municipality the points lie in.
const city = (id: string, name: string, postcode: string, over: Partial<DocumentRow> = {}): DocumentRow =>
  street(id, name, '', 'NY', postcode, 40.748, -73.985, { locality: null, localities: null, municipalities: ['New York'], locality_addresses: 900_000, ...over })

const place = (id: number, name: string, admin1: string, population: number, alternates: string[], lat: number, lng: number): GeoNamesPlace =>
  ({ id, name, ascii: name, alternates, lat, lng, feature: population > 1_000_000 ? 'PPLA2' : 'PPL', country: 'US', admin1, population, timezone: 'America/New_York' }) as GeoNamesPlace

const documents = [
  city('101', '5 Avenue', '10001'),
  city('102', 'Wall Street', '10005', { lat: 40.706, lon: -74.009 }),
  city('103', 'West 34 Street', '10001'),
  city('104', 'New York Avenue', '11210', { lat: 40.63, lon: -73.945 }),
  street('201', '5th Avenue', 'New Rochelle', 'NY', '10801', 40.91, -73.79),
  street('202', '5th Avenue', 'New Hyde Park', 'NY', '11040', 40.73, -73.68),
  street('203', 'FIFTH Avenue', 'New London', 'NC', '28127', 35.44, -80.21),
  street('204', 'West 34th Street', 'Wilmington', 'DE', '19802', 39.75, -75.54),
  street('205', 'Wall Street', 'Norwalk', 'CT', '06850', 41.11, -73.41),
].map(row => toDocument(row))

const places = [
  toPlaceDocument(place(5128581, 'New York City', 'NY', 8_804_190, ['NYC', 'New York', 'Nova York'], 40.714, -74.006), 'New York', 'geonames-us', { display: { en: 'New York City' }, names: ['New York City', 'New York'] }),
  toPlaceDocument(place(5082331, 'York', 'NE', 7_864, ['New York', 'Jork'], 40.868, -97.592), 'Nebraska', 'geonames-us'),
  toPlaceDocument(place(5116495, 'East New York', 'NY', 173_198, [], 40.667, -73.882), 'New York', 'geonames-us'),
  toPlaceDocument(place(5106292, 'West New York', 'NJ', 53_343, [], 40.788, -74.014), 'New Jersey', 'geonames-us'),
]

const dir = mkdtempSync(join(tmpdir(), 'mapshq-numbered-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

for (const [engine, create] of [
  ['memory', () => new MemoryStreetIndex()],
  ['sqlite', () => new SqliteStreetIndex({ dir })],
] as Array<[string, () => StreetIndex]>) {
  describe(`New York City on the ${engine} engine (#239)`, () => {
    let index: StreetIndex
    beforeAll(async () => {
      index = create()
      await index.createRelease('nyc')
      await index.import('nyc', [...documents, ...places].map(toSearchDocument))
      await index.activate('nyc')
    })
    const first = async (q: string, types?: Array<'place'>): Promise<string | undefined> =>
      (await suggest({ q, params: { limit: 5, ...(types ? { types } : {}) } }, { index, store: null, attribution: () => '' }, { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 5000 })).body.results[0]?.text

    it('finds an avenue however its number is typed, in the city that was named', async () => {
      for (const q of ['350 Fifth Ave New York', '350 5th Ave New York NY', '350 5th Avenue, New York, NY 10118', '350 5 Ave New York', '5th ave new york', 'fifth avenue new york'])
        expect([q, await first(q)]).toEqual([q, expect.stringContaining('5th Avenue, New York')])
    })

    it('finds streets by the city their register leaves out', async () => {
      expect(await first('11 Wall Street New York')).toContain('Wall Street, New York')
      expect(await first('20 W 34th St New York')).toContain('West 34th Street, New York')
    })

    it('still finds a namesake in the city that was named', async () => {
      expect(await first('350 5th Ave New Rochelle')).toContain('5th Avenue, New Rochelle')
      expect(await first('fifth avenue new london')).toContain('New London')
    })

    it('puts New York City first for "New York" among places', async () => {
      expect(await first('New York', ['place'])).toBe('New York City, New York')
    })
  })
}
