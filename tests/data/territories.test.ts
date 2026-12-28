import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import type { DocumentRow } from '../../app/Data/Clustering'
import { describe, expect, it } from 'bun:test'
import { toDocument } from '../../app/Data/Clustering'
import { divisionDocuments } from '../../app/Data/Divisions'
import { placeDocuments, placesOf } from '../../app/Data/Places'
import { LocalityPopulations } from '../../app/Data/Populations'
import { homeCountry, partNamesAt, PARTS } from '../../app/Data/Territories'
import { PROFILE_COUNTRIES } from '../../app/Search/profiles'

const place = (over: Partial<GeoNamesPlace>): GeoNamesPlace => ({
  id: 935264, name: 'Saint-Denis', ascii: 'Saint-Denis', alternates: [], lat: -20.88231, lng: 55.4504, feature: 'PPLA', country: 'RE', admin1: 'RE', population: 147_931, timezone: 'Indian/Reunion', ...over,
})

describe('overseas parts filed under a code of their own (#419)', () => {
  it('belong to the country their addresses are in', () => {
    expect(['RE', 'AX', 'PR', 'FR', 'JP'].map(homeCountry)).toEqual(['FR', 'FI', 'US', 'FR', 'JP'])
    for (const part of Object.values(PARTS)) expect(PROFILE_COUNTRIES).toContain(part.country)
  })

  it('are told by postcode where addresses name no region', () => {
    expect(partNamesAt('FR', '97400')).toEqual(['la reunion', 'reunion', 'ile de la reunion'])
    expect(partNamesAt('FR', '97150')).toEqual(['saint martin'])
    expect(partNamesAt('FR', '97110')).toEqual(['guadeloupe'])
    expect(partNamesAt('FI', '22100')[0]).toBe('aland')
    for (const [country, postcode] of [['FR', '75002'], ['FI', '00100'], ['DE', '97400'], ['US', '00901'], ['FR', null]] as const) expect(partNamesAt(country, postcode)).toEqual([])
  })

  it('give their towns to that country, in a region of their name', () => {
    const towns = [place({}), place({ id: 1, name: 'Paris', lat: 48.85, lng: 2.35, country: 'FR', admin1: '11', feature: 'PPLC' }), place({ id: 2, name: 'Port Louis', country: 'MU' })]
    expect(placesOf(towns, ['FR']).map(p => p.name)).toEqual(['Saint-Denis', 'Paris'])
    const { documents, counts } = placeDocuments(towns, new Map([['FR.11', 'Île-de-France'], ['RE.RE', 'Réunion']]), ['*'], country => homeCountry(country) === 'FR' ? 'geonames-fr' : undefined)
    expect(counts).toEqual({ FR: 2 })
    // `st denis` as every French town is kept, since that is what a query is turned into.
    expect(documents.find(d => d.d_street === 'Saint-Denis')).toMatchObject({ name: 'st denis', country: 'FR', region: ['la reunion', 'reunion', 'ile de la reunion'], d_region: 'La Réunion', source: 'geonames-fr' })
  })

  it('are a region of that country, which stays where it was', () => {
    const paris = place({ id: 1, name: 'Paris', lat: 48.85, lng: 2.35, country: 'FR', admin1: '11', feature: 'PPLC', population: 2_100_000 })
    const { documents, counts } = divisionDocuments({
      countries: [
        { kind: 'country', code: 'FR', id: 3017382, name: 'France', ascii: 'France', country: 'FR', population: 67_000_000 },
        { kind: 'country', code: 'RE', id: 935317, name: 'Reunion', ascii: 'Reunion', country: 'RE', population: 776_948 },
      ],
      regions: [],
      districts: [],
      places: [place({}), paris],
      placeDistricts: new Map(),
      importance: () => 0,
      sourceFor: () => 'geonames-fr',
    })
    expect(counts).toEqual({ country: 1, region: 1, district: 0 })
    expect(documents.find(d => d.kind === 'country')).toMatchObject({ d_street: 'France', location: [48.85, 2.35] })
    expect(documents.find(d => d.kind === 'region')).toMatchObject({ d_street: 'La Réunion', country: 'FR', location: [-20.88231, 55.4504] })
  })

  it('count the people of a town for its streets, which are found by the island too', () => {
    const populations = new LocalityPopulations('FR', [place({})])
    expect(populations.of(['saint denis'], -20.88, 55.45)).toBe(147_931)
    const row = { id: '1', country: 'FR', region: null, locality: 'Saint-Denis', postal_city: null, street: 'Rue de Paris', lat: -20.88, lon: 55.45, min_lat: -20.88, min_lon: 55.45, max_lat: -20.88, max_lon: 55.45, postcode: '97400', postcodes: ['97400'], n_addr: 200, locality_addresses: 49_714, source: 'ban' } as unknown as DocumentRow
    expect(toDocument(row, populations)).toMatchObject({ region: ['la reunion', 'reunion', 'ile de la reunion'], d_region: '' })
    expect(toDocument({ ...row, postcode: '93200', postcodes: ['93200'] }, populations).region).toEqual([])
  })
})
