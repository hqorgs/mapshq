import type { StreetImportDocument } from '../../../app/Data/StreetDocument'
import { describe, expect, it } from 'bun:test'
import { toDocument } from '../../../app/Data/Clustering'
import { detectStreetLanguage, extractStreetLanguageNames, mergeBilingualStreets } from '../../../app/Data/Multilingual'
import { toPlaceDocument } from '../../../app/Data/Places'
import { streetDocumentProblems, toSearchDocument } from '../../../app/Data/StreetDocument'
import { streetId } from '../../../app/Data/StreetKey'
import { formatResults } from '../../../app/Search/format'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { profileFor } from '../../../app/Search/profiles'
import { retrieve } from '../../../app/Search/retrieve'
import { suggest } from '../../../app/Search/suggest'

interface BilingualCase {
  region: string
  country: string
  primaryLang: string
  secondaryLang: string
  primaryStreet: string
  secondaryStreet: string
  primaryLocality: string
  secondaryLocality: string
  postcode: string
  lat: number
  lng: number
  queryPrimary: string
  querySecondary: string
}

const BILINGUAL_CASES: readonly BilingualCase[] = [
  {
    region: 'Brussels (BE)',
    country: 'BE',
    primaryLang: 'fr',
    secondaryLang: 'nl',
    primaryStreet: 'Rue Neuve',
    secondaryStreet: 'Nieuwstraat',
    primaryLocality: 'Bruxelles',
    secondaryLocality: 'Brussel',
    postcode: '1000',
    lat: 50.8527,
    lng: 4.3551,
    queryPrimary: 'Rue Neuve Bruxelles',
    querySecondary: 'Nieuwstraat Brussel',
  },
  {
    region: 'Ottawa / Montreal (CA)',
    country: 'CA',
    primaryLang: 'en',
    secondaryLang: 'fr',
    primaryStreet: 'Wellington Street',
    secondaryStreet: 'Rue Wellington',
    primaryLocality: 'Ottawa',
    secondaryLocality: 'Ottawa',
    postcode: 'K1A 0A9',
    lat: 45.4236,
    lng: -75.7009,
    queryPrimary: 'Wellington Street Ottawa',
    querySecondary: 'Rue Wellington Ottawa',
  },
  {
    region: 'Biel / Bienne (CH)',
    country: 'CH',
    primaryLang: 'de',
    secondaryLang: 'fr',
    primaryStreet: 'Bahnhofstrasse',
    secondaryStreet: 'Rue de la Gare',
    primaryLocality: 'Biel',
    secondaryLocality: 'Bienne',
    postcode: '2502',
    lat: 47.1332,
    lng: 7.2435,
    queryPrimary: 'Bahnhofstrasse Biel',
    querySecondary: 'Rue de la Gare Bienne',
  },
  {
    region: 'Helsinki (FI)',
    country: 'FI',
    primaryLang: 'fi',
    secondaryLang: 'sv',
    primaryStreet: 'Mannerheimintie',
    secondaryStreet: 'Mannerheimvagen',
    primaryLocality: 'Helsinki',
    secondaryLocality: 'Helsingfors',
    postcode: '00100',
    lat: 60.1699,
    lng: 24.9384,
    queryPrimary: 'Mannerheimintie Helsinki',
    querySecondary: 'Mannerheimvagen Helsingfors',
  },
  {
    region: 'Barcelona (ES)',
    country: 'ES',
    primaryLang: 'es',
    secondaryLang: 'ca',
    primaryStreet: 'Calle de Balmes',
    secondaryStreet: 'Carrer de Balmes',
    primaryLocality: 'Barcelona',
    secondaryLocality: 'Barcelona',
    postcode: '08007',
    lat: 41.3917,
    lng: 2.1604,
    queryPrimary: 'Calle de Balmes Barcelona',
    querySecondary: 'Carrer de Balmes Barcelona',
  },
  {
    region: 'South Tyrol / Bolzano (IT)',
    country: 'IT',
    primaryLang: 'it',
    secondaryLang: 'de',
    primaryStreet: 'Via Museo',
    secondaryStreet: 'Museumstrasse',
    primaryLocality: 'Bolzano',
    secondaryLocality: 'Bozen',
    postcode: '39100',
    lat: 46.4998,
    lng: 11.3502,
    queryPrimary: 'Via Museo Bolzano',
    querySecondary: 'Museumstrasse Bozen',
  },
  {
    region: 'Luxembourg (LU)',
    country: 'LU',
    primaryLang: 'fr',
    secondaryLang: 'de',
    primaryStreet: 'Rue de la Liberte',
    secondaryStreet: 'Freiheitsstrasse',
    primaryLocality: 'Luxembourg',
    secondaryLocality: 'Luxemburg',
    postcode: '1930',
    lat: 49.6054,
    lng: 6.1319,
    queryPrimary: 'Rue de la Liberte Luxembourg',
    querySecondary: 'Freiheitsstrasse Luxemburg',
  },
  {
    region: 'Dublin (IE)',
    country: 'IE',
    primaryLang: 'en',
    secondaryLang: 'ga',
    primaryStreet: 'Grafton Street',
    secondaryStreet: 'Sraid Grafton',
    primaryLocality: 'Dublin',
    secondaryLocality: 'Baile Atha Cliath',
    postcode: 'D02',
    lat: 53.3419,
    lng: -6.2593,
    queryPrimary: 'Grafton Street Dublin',
    querySecondary: 'Sraid Grafton Baile Atha Cliath',
  },
]

function makeRow(c: BilingualCase, secondary: boolean) {
  const street = secondary ? c.secondaryStreet : c.primaryStreet
  const locality = secondary ? c.secondaryLocality : c.primaryLocality
  return {
    id: streetId({ country: c.country, region: '', locality, street }).toString(),
    country: c.country,
    street,
    locality,
    region: '',
    postcode: c.postcode,
    localities: [locality],
    postal_cities: [locality],
    districts: [],
    regions: [],
    postcodes: [c.postcode],
    // A register that writes a street in both languages gives both the same houses, but for a few.
    n_addr: secondary ? 38 : 40,
    lat: c.lat + (secondary ? 0.0001 : 0),
    lon: c.lng + (secondary ? 0.0001 : 0),
    min_lon: c.lng - 0.0005,
    min_lat: c.lat - 0.0005,
    max_lon: c.lng + 0.0005,
    max_lat: c.lat + 0.0005,
    locality_addresses: 5000,
    source: 'overture',
  }
}

describe('multilingual and bilingual street & place names (#149)', () => {
  it('detects official street languages from street-type vocabulary and compound suffixes', () => {
    expect(detectStreetLanguage('Rue Neuve', profileFor('BE')!)).toBe('fr')
    expect(detectStreetLanguage('Nieuwstraat', profileFor('BE')!)).toBe('nl')
    expect(detectStreetLanguage('Bahnhofstrasse', profileFor('CH')!)).toBe('de')
    expect(detectStreetLanguage('Rue de la Gare', profileFor('CH')!)).toBe('fr')
    expect(detectStreetLanguage('Mannerheimintie', profileFor('FI')!)).toBe('fi')
    expect(detectStreetLanguage('Mannerheimvägen', profileFor('FI')!)).toBe('sv')
    expect(detectStreetLanguage('Carrer de Balmes', profileFor('ES')!)).toBe('ca')
    expect(detectStreetLanguage('Calle de Balmes', profileFor('ES')!)).toBe('es')
    expect(detectStreetLanguage('Via Museo', profileFor('IT')!)).toBe('it')
    expect(detectStreetLanguage('Museumstraße', profileFor('IT')!)).toBe('de')
    expect(detectStreetLanguage('Sráid Grafton', profileFor('IE')!)).toBe('ga')
  })

  it('extracts per-language display names and folded alternates from slash-separated bilingual names', () => {
    const extracted = extractStreetLanguageNames('Rue Neuve / Nieuwstraat', 'Bruxelles / Brussel', profileFor('BE'))
    expect(extracted.names.fr?.street).toBe('Rue Neuve')
    expect(extracted.names.nl?.street).toBe('Nieuwstraat')
    expect(extracted.names.fr?.locality).toBe('Bruxelles')
    expect(extracted.names.nl?.locality).toBe('Brussel')
    expect(extracted.alt).toContain('rue neuve')
    expect(extracted.alt).toContain('nieuw str')
  })

  it('merges same-street bilingual documents into one document per street across all launch regions', () => {
    const rawDocs: StreetImportDocument[] = []
    for (const c of BILINGUAL_CASES) {
      rawDocs.push(toDocument(makeRow(c, false)))
      rawDocs.push(toDocument(makeRow(c, true)))
    }
    expect(rawDocs).toHaveLength(BILINGUAL_CASES.length * 2)

    const merged = mergeBilingualStreets(rawDocs)
    expect(merged.mergedCount).toBe(BILINGUAL_CASES.length)
    expect(merged.documents).toHaveLength(BILINGUAL_CASES.length)
    expect(merged.redirects.size).toBe(BILINGUAL_CASES.length)

    for (const doc of merged.documents) {
      expect(streetDocumentProblems(doc)).toEqual([])
      expect(doc.n_addr).toBe(78)
      expect(Object.keys(doc.d_names ?? {}).length).toBeGreaterThanOrEqual(2)
    }
  })

  it('keeps apart two streets that only cross or lie side by side', () => {
    const street = (name: string, n_addr: number, bbox: [number, number, number, number], country = 'ES', locality = 'Barcelona'): StreetImportDocument => toDocument({
      ...makeRow({ ...BILINGUAL_CASES[4]!, country, primaryStreet: name, primaryLocality: locality }, false),
      n_addr,
      lat: (bbox[1] + bbox[3]) / 2,
      lon: (bbox[0] + bbox[2]) / 2,
      min_lon: bbox[0],
      min_lat: bbox[1],
      max_lon: bbox[2],
      max_lat: bbox[3],
    })
    const mallorca = street('CALLE MALLORCA', 273, [2.1406, 41.3777, 2.1851, 41.4111])
    const diagonal = street('AVINGUDA DIAGONAL', 183, [2.1402, 41.3773, 2.1853, 41.4110])
    // One name, two streets: a square and the avenue that starts there.
    const square = street('PLAÇA CATALUNYA', 12, [2.1690, 41.3860, 2.1710, 41.3880])
    const avenue = street('AVENIDA CATALUNYA', 40, [2.1695, 41.3865, 2.1715, 41.3890])
    // Two houses on a corner stand on the same ground.
    const corner = street('CALLE NOU', 2, [2.1000, 41.4000, 2.1001, 41.4001])
    const other = street('CARRER VELL', 2, [2.1000, 41.4000, 2.1001, 41.4001])
    const merged = mergeBilingualStreets([mallorca, diagonal, square, avenue, corner, other])
    expect(merged.mergedCount).toBe(0)
    expect(merged.documents).toHaveLength(6)
  })

  it('returns the exact same feature id for both official names and only changes display text with language', async () => {
    const rawDocs: StreetImportDocument[] = []
    for (const c of BILINGUAL_CASES) {
      rawDocs.push(toDocument(makeRow(c, false)))
      rawDocs.push(toDocument(makeRow(c, true)))
    }
    const { documents } = mergeBilingualStreets(rawDocs)
    const index = new MemoryStreetIndex()
    await index.createRelease('bilingual-test')
    await index.import('bilingual-test', documents.map(toSearchDocument))
    await index.activate('bilingual-test')

    const deps = { index, attribution: () => 'MapsHQ' }
    const cfg = { deadlineMs: 500, candidatesPerHypothesis: 10, probeStreets: 5, maxInterpolationGapMeters: 300, defaultLimit: 5 }

    for (const c of BILINGUAL_CASES) {
      const a = await suggest(
        { q: c.queryPrimary, params: { countries: [c.country], limit: 5, language: c.primaryLang }, complete: false },
        deps,
        cfg,
      )
      const b = await suggest(
        { q: c.querySecondary, params: { countries: [c.country], limit: 5, language: c.secondaryLang }, complete: false },
        deps,
        cfg,
      )

      expect(a.body.results.length, `${c.region} primary query returned no results`).toBeGreaterThan(0)
      expect(b.body.results.length, `${c.region} secondary query returned no results`).toBeGreaterThan(0)

      const firstA = a.body.results[0]!
      const firstB = b.body.results[0]!

      // Same feature id in both official languages!
      expect(firstA.id, `${c.region} ids must match`).toBe(firstB.id)
      expect(firstA.properties.id).toBe(firstB.properties.id)

      // Display names reflect requested language.
      expect(firstA.properties.street).toBe(c.primaryStreet)
      expect(firstB.properties.street).toBe(c.secondaryStreet)

      // Retrieve with language=primary vs language=secondary changes ONLY display name, nothing else.
      const retA = await retrieve(firstA.id!, deps, { maxInterpolationGapMeters: 300, language: c.primaryLang })
      const retB = await retrieve(firstA.id!, deps, { maxInterpolationGapMeters: 300, language: c.secondaryLang })
      const rA = retA.body.results[0]!
      const rB = retB.body.results[0]!

      expect(rA.id).toBe(rB.id)
      expect(rA.center).toEqual(rB.center)
      expect(rA.placeType).toBe(rB.placeType)
      expect(rA.relevance).toBe(rB.relevance)
      expect(rA.properties.confidence).toBe(rB.properties.confidence)
      expect(rA.properties.accuracy).toBe(rB.properties.accuracy)
      expect(rA.properties.source).toBe(rB.properties.source)
      expect(rA.properties.country_code).toBe(rB.properties.country_code)
      expect(rA.properties.postcode).toBe(rB.properties.postcode)
      expect(rA.properties.street).toBe(c.primaryStreet)
      expect(rB.properties.street).toBe(c.secondaryStreet)
    }
  })

  it('attaches language-keyed display names to bilingual place documents and switches display by language', () => {
    const place = toPlaceDocument(
      { id: 2800866, name: 'Brussels', ascii: 'Brussels', alternates: ['Bruxelles', 'Brussel'], lat: 50.85045, lng: 4.34878, feature: 'PPLC', country: 'BE', admin1: 'BRU', population: 1_019_022 },
      'Brussels-Capital',
      'geonames-be',
      { display: { fr: 'Bruxelles', nl: 'Brussel', de: 'Brüssel', en: 'Brussels' }, names: ['Bruxelles', 'Brussel', 'Brüssel', 'Brussels'] },
    )
    expect(streetDocumentProblems(place)).toEqual([])
    expect(place.d_names?.fr?.locality).toBe('Bruxelles')
    expect(place.d_names?.nl?.locality).toBe('Brussel')
    // English is not an official language in BE profile, so ignored for d_names.
    expect(place.d_names?.en).toBeUndefined()

    const doc = toSearchDocument(place)
    const fr = formatResults([{ document: doc, id: 'p:be', source: 'geonames-be', relevance: 1 }], 'GeoNames', { language: 'fr' })
    const nl = formatResults([{ document: doc, id: 'p:be', source: 'geonames-be', relevance: 1 }], 'GeoNames', { language: 'nl' })
    expect(fr.results[0]!.properties.name).toBe('Bruxelles')
    expect(nl.results[0]!.properties.name).toBe('Brussel')
    expect(fr.results[0]!.id).toBe(nl.results[0]!.id)
    expect(fr.results[0]!.center).toEqual(nl.results[0]!.center)
  })
})
