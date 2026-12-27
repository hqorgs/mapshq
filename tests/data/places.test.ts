import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import { describe, expect, it } from 'bun:test'
import { MAX_ALTERNATES, placeAlternates, placeDocuments, placeId, placeLevel, toPlaceDocument } from '../../app/Data/Places'
import { streetDocumentProblems, toSearchDocument } from '../../app/Data/StreetDocument'

const place = (over: Partial<GeoNamesPlace>): GeoNamesPlace => ({
  id: 2988507, name: 'Paris', ascii: 'Paris', alternates: [], lat: 48.85341, lng: 2.3488, feature: 'PPLC', country: 'FR', admin1: '11', population: 2138551, timezone: 'Europe/Paris', ...over,
})

describe('places from GeoNames (#29)', () => {
  it('makes a valid Tier 1 place document with a stable id, region and source', () => {
    const doc = toPlaceDocument(place({}), 'Île-de-France', 'geonames-fr')
    expect(streetDocumentProblems(doc)).toEqual([])
    expect(doc).toMatchObject({ kind: 'place', name: 'paris', region: ['ile de france'], country: 'FR', source: 'geonames-fr', d_region: 'Île-de-France' })
    expect(doc.id).toBe(placeId(2988507))
    expect(placeId(2988507)).toBe(placeId(2988507))
    expect(toSearchDocument(doc).kind).toBe('place')
  })

  it('keeps Latin-script alternates, so bilingual places answer to both names', () => {
    const alts = placeAlternates(place({ name: 'Brussels', ascii: 'Brussels', alternates: ['Bruxelles', 'Brussel', 'Брюссель', 'ブリュッセル', 'Bruxelles', 'Brussels'] }))
    // Cyrillic is transliterated by the shared normalizer (#31); other scripts are dropped.
    expect(alts).toEqual(['brussel', 'brjussel', 'bruxelles'])
    expect(placeAlternates(place({ alternates: Array.from({ length: 40 }, (_, i) => `Name ${i}`) })).length).toBe(MAX_ALTERNATES)
  })

  it('weighs capitals and seats above other places of the same size', () => {
    expect(placeLevel('PPLC', 500)).toBe('city')
    expect(placeLevel('PPLA2', 500)).toBe('town')
    expect(placeLevel('PPL', 50_000)).toBe('town')
    expect(placeLevel('PPL', 800)).toBe('village')
    const capital = toPlaceDocument(place({ population: 50_000 }), undefined, 's').importance
    const other = toPlaceDocument(place({ feature: 'PPL', population: 50_000 }), undefined, 's').importance
    expect(capital).toBeGreaterThan(other)
  })

  it('keeps launch countries with an approved source, populated places only, sorted by id', () => {
    const places = [
      place({}),
      place({ id: 1, name: 'Lyon', feature: 'PPLA', admin1: '84', population: 500_000 }),
      place({ id: 2, name: 'Bavaria lake', feature: 'LK', country: 'DE' }),
      place({ id: 3, name: 'Berlin', feature: 'PPLC', country: 'DE', admin1: '16' }),
      place({ id: 4, name: 'Ottawa', feature: 'PPLC', country: 'CA', admin1: '08' }),
    ]
    const admin1 = new Map([['FR.11', 'Île-de-France'], ['FR.84', 'Auvergne-Rhône-Alpes']])
    const { documents, counts } = placeDocuments(places, admin1, ['FR', 'DE'], c => (c === 'FR' ? 'geonames-fr' : undefined))
    expect(counts).toEqual({ FR: 2 })
    expect(documents.map(d => d.d_street).sort()).toEqual(['Lyon', 'Paris'])
    expect(documents.map(d => BigInt(d.id))).toEqual(documents.map(d => BigInt(d.id)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))
  })

  it('weighs a seat nobody counted above a village, and no other place without people', () => {
    const weight = (feature: string, population: number): number => toPlaceDocument(place({ feature, population, country: 'GR' }), undefined, 's').importance
    expect(weight('PPLA3', 0)).toBeGreaterThan(weight('PPL', 369))
    expect(weight('PPLA3', 0)).toBe(weight('PPLA3', 1_000))
    expect(weight('PPLA4', 0)).toBeLessThan(weight('PPLA4', 100))
    expect(weight('PPL', 0)).toBeLessThan(weight('PPL', 100))
  })

  it('names a place in the canonical form the query side searches for, with the written form too', () => {
    const doc = toPlaceDocument(place({ id: 2980291, name: 'Saint-Étienne', ascii: 'Saint-Etienne', feature: 'PPLA2', admin1: '84', population: 171483 }), undefined, 'geonames-fr')
    expect(doc.name).toBe('st etienne')
    expect(doc.name_alt).toContain('saint etienne')
    expect(doc.locality).toEqual(expect.arrayContaining(['st etienne', 'saint etienne']))
    expect(streetDocumentProblems(doc)).toEqual([])
  })

  it('supports wildcard "*" countries with per-country and global GeoNames source fallback', () => {
    const places = [
      place({ id: 10, name: 'Paris', country: 'FR' }),
      place({ id: 11, name: 'Tokyo', country: 'JP', lat: 35.6895, lng: 139.6917 }),
      place({ id: 12, name: 'Sydney', country: 'AU', lat: -33.8688, lng: 151.2093 }),
    ]
    const { documents, counts, sourcesByCountry } = placeDocuments(
      places,
      new Map(),
      ['*'],
      c => (c === 'FR' ? 'geonames-fr' : 'geonames-global'),
    )
    expect(counts).toEqual({ FR: 1, JP: 1, AU: 1 })
    expect(sourcesByCountry).toEqual({ FR: 'geonames-fr', JP: 'geonames-global', AU: 'geonames-global' })
    expect(documents.find(d => d.country === 'JP')?.source).toBe('geonames-global')
  })
})
