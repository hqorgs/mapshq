import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import { describe, expect, it } from 'bun:test'
import { countyOf } from '../../app/Data/CountyNames'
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

  it('indexes and shows Philippine provinces and Metro Manila from GeoNames second-level divisions (#406)', () => {
    const tagbilaran = toPlaceDocument(
      place({ id: 1684309, name: 'Tagbilaran', ascii: 'Tagbilaran', country: 'PH', admin1: '07', lat: 9.6475, lng: 123.8531, feature: 'PPLA2', population: 104_976, timezone: 'Asia/Manila' }),
      'Central Visayas',
      'geonames-ph',
      undefined,
      countyOf({ country: 'PH', name: 'Province of Bohol' }),
    )
    expect(tagbilaran.d_region).toBe('Bohol')
    expect(tagbilaran.region).toEqual(['central visayas', 'bohol'])
    expect(streetDocumentProblems(tagbilaran)).toEqual([])

    const makati = toPlaceDocument(
      place({ id: 1703417, name: 'Makati', ascii: 'Makati', country: 'PH', admin1: 'NCR', lat: 14.5503, lng: 121.0327, feature: 'PPL', population: 629_616, timezone: 'Asia/Manila' }),
      'National Capital Region',
      'geonames-ph',
      undefined,
      countyOf({ country: 'PH', name: 'Southern Manila District' }),
    )
    expect(makati.d_region).toBe('Metro Manila')
    expect(makati.region).toEqual(['national capital region', 'metro manila', 'ncr'])
    expect(streetDocumentProblems(makati)).toEqual([])
  })

  it('indexes Philippine ADM3 cities and brgy cross-aliases on GeoNames barangays (#406)', () => {
    const places = [
      place({ id: 1693038, name: 'Poblacion', ascii: 'Poblacion', country: 'PH', admin1: 'NCR', lat: 14.565, lng: 121.031, feature: 'PPLX', population: 25_000, timezone: 'Asia/Manila' }),
      place({ id: 1693040, name: 'Poblacion', ascii: 'Poblacion', country: 'PH', admin1: '07', lat: 9.648, lng: 123.854, feature: 'PPL', population: 12_000, timezone: 'Asia/Manila' }),
      place({ id: 1693042, name: 'Barangay Poblacion', ascii: 'Barangay Poblacion', country: 'PH', admin1: '07', lat: 10.30, lng: 123.89, feature: 'PPLX', population: 18_000, timezone: 'Asia/Manila' }),
    ]
    const admin1 = new Map([['PH.NCR', 'National Capital Region'], ['PH.07', 'Central Visayas']])
    const counties = new Map([
      [1693038, countyOf({ country: 'PH', name: 'Southern Manila District' })],
      [1693040, countyOf({ country: 'PH', name: 'Province of Bohol' })],
      [1693042, countyOf({ country: 'PH', name: 'Province of Cebu' })],
    ])
    const municipalities = new Map([
      [1693038, 'Makati'],
      [1693040, 'Tagbilaran City'],
      [1693042, 'Cebu City'],
    ])
    const { documents } = placeDocuments(
      places,
      admin1,
      ['PH'],
      () => 'geonames-ph',
      undefined,
      p => counties.get(p.id),
      p => municipalities.get(p.id),
    )
    const byId = new Map(documents.map(doc => [doc.id, doc]))
    const makatiPob = byId.get(placeId(1693038))!
    expect(makatiPob.name).toBe('poblacion')
    expect(makatiPob.name_alt).toContain('brgy poblacion')
    expect(makatiPob.d_district).toBe('Makati')
    expect(makatiPob.locality).toEqual(expect.arrayContaining(['poblacion', 'makati', 'makati city']))
    expect(makatiPob.region).toEqual(expect.arrayContaining(['metro manila', 'ncr', 'makati', 'makati city']))
    expect(streetDocumentProblems(makatiPob)).toEqual([])

    const tagbilaranPob = byId.get(placeId(1693040))!
    expect(tagbilaranPob.name).toBe('poblacion')
    expect(tagbilaranPob.name_alt).toContain('brgy poblacion')
    expect(tagbilaranPob.d_district).toBe('Tagbilaran City')
    expect(tagbilaranPob.locality).toEqual(expect.arrayContaining(['poblacion', 'tagbilaran city', 'tagbilaran']))
    expect(tagbilaranPob.region).toEqual(expect.arrayContaining(['bohol', 'tagbilaran city', 'tagbilaran']))
    expect(streetDocumentProblems(tagbilaranPob)).toEqual([])

    // Top-level PH cities keep clean `City, Province` display without a redundant or sub-city ADM3 district.
    const cityRes = placeDocuments(
      [
        place({ id: 1701668, name: 'Manila', ascii: 'Manila', country: 'PH', admin1: 'NCR', lat: 14.6042, lng: 120.9822, feature: 'PPLC', population: 1_600_000, timezone: 'Asia/Manila' }),
        place({ id: 1703417, name: 'Makati City', ascii: 'Makati City', country: 'PH', admin1: 'NCR', lat: 14.5503, lng: 121.0327, feature: 'PPLA2', population: 510_383, timezone: 'Asia/Manila' }),
        place({ id: 1715348, name: 'Davao', ascii: 'Davao', country: 'PH', admin1: '11', lat: 7.0731, lng: 125.6128, feature: 'PPLA', population: 1_848_947, timezone: 'Asia/Manila' }),
        place({ id: 10628881, name: 'Apas', ascii: 'Apas', country: 'PH', admin1: '07', lat: 10.3389, lng: 123.9044, feature: 'PPL', population: 22_566, timezone: 'Asia/Manila' }),
      ],
      new Map([['PH.NCR', 'National Capital Region'], ['PH.11', 'Davao'], ['PH.07', 'Central Visayas']]),
      ['PH'],
      () => 'geonames-ph',
      undefined,
      p => p.admin1 === 'NCR'
        ? countyOf({ country: 'PH', name: 'Southern Manila District' })
        : p.admin1 === '11'
          ? countyOf({ country: 'PH', name: 'Province of Davao del Sur' })
          : countyOf({ country: 'PH', name: 'Province of Cebu' }),
      p => p.id === 1701668 ? 'Santa Cruz' : p.id === 1703417 ? 'Makati' : p.id === 1715348 ? 'Davao City' : 'Cebu City',
    )
    const cityById = new Map(cityRes.documents.map(doc => [doc.id, doc]))
    expect(cityById.get(placeId(1701668))?.d_district).toBeUndefined()
    expect(cityById.get(placeId(1701668))?.name_alt).not.toContain('brgy manila')
    expect(cityById.get(placeId(1703417))?.d_district).toBeUndefined()
    expect(cityById.get(placeId(1703417))?.name_alt).toContain('makati')
    expect(cityById.get(placeId(1715348))?.d_district).toBeUndefined()
    expect(cityById.get(placeId(1715348))?.name_alt).toContain('davao city')
    const cebuApas = cityById.get(placeId(10628881))!
    expect(cebuApas.d_district).toBe('Cebu City')
    expect(cebuApas.name_alt).toContain('brgy apas')
    expect(cebuApas.locality).toEqual(expect.arrayContaining(['apas', 'cebu city', 'cebu']))

    const cebuPob = byId.get(placeId(1693042))!
    expect(cebuPob.name).toBe('brgy poblacion')
    expect(cebuPob.name_alt).toContain('poblacion')
    expect(cebuPob.d_district).toBe('Cebu City')
    expect(cebuPob.region).toEqual(expect.arrayContaining(['cebu', 'cebu city']))
    expect(streetDocumentProblems(cebuPob)).toEqual([])
  })
})
