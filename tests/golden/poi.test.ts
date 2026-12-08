import type { OverturePlaceInput } from '../../app/Search/Schemas/pois'
import { describe, expect, it } from 'bun:test'
import { filterOverturePlaces, overturePlacesSql } from '../../app/Jobs/IngestOverturePlacesJob'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { retrieve } from '../../app/Search/retrieve'
import { OVERTURE_PLACES_SOURCE, POI_COLLECTION_SCHEMA, poiImportance, toPoiDocument } from '../../app/Search/Schemas/pois'
import { suggest } from '../../app/Search/suggest'

const WELL_KNOWN_POIS: readonly OverturePlaceInput[] = [
  { id: 'us-smithsonian', name: 'Smithsonian National Air and Space Museum', category: 'museum', confidence: 0.96, hasContact: true, country: 'US', lat: 38.8882, lng: -77.0199, street: '600 Independence Ave SW', locality: 'Washington', region: 'DC', postcode: '20560' },
  { id: 'gb-british-museum', name: 'British Museum', category: 'museum', confidence: 0.98, hasContact: true, country: 'GB', lat: 51.5194, lng: -0.1270, street: 'Great Russell Street', locality: 'London', postcode: 'WC1B 3DG' },
  { id: 'fr-louvre', name: 'Musée du Louvre', alternates: ['Louvre Museum'], category: 'museum', confidence: 0.99, hasContact: true, country: 'FR', lat: 48.8606, lng: 2.3376, street: 'Rue de Rivoli', locality: 'Paris', postcode: '75001' },
  { id: 'de-brandenburg', name: 'Brandenburger Tor', alternates: ['Brandenburg Gate'], category: 'landmark', confidence: 0.97, hasContact: true, country: 'DE', lat: 52.5163, lng: 13.3777, street: 'Pariser Platz', locality: 'Berlin', postcode: '10117' },
  { id: 'ca-cn-tower', name: 'CN Tower', category: 'landmark', confidence: 0.98, hasContact: true, country: 'CA', lat: 43.6426, lng: -79.3871, street: '290 Bremner Blvd', locality: 'Toronto', region: 'ON', postcode: 'M5V 3L9' },
  { id: 'nl-rijksmuseum', name: 'Rijksmuseum', category: 'museum', confidence: 0.97, hasContact: true, country: 'NL', lat: 52.3600, lng: 4.8852, street: 'Museumstraat 1', locality: 'Amsterdam', postcode: '1071 XX' },
  { id: 'es-prado', name: 'Museo Nacional del Prado', alternates: ['Prado Museum'], category: 'museum', confidence: 0.98, hasContact: true, country: 'ES', lat: 40.4138, lng: -3.6921, street: 'Calle de Ruiz de Alarcón 23', locality: 'Madrid', postcode: '28014' },
  { id: 'it-colosseum', name: 'Colosseo', alternates: ['Colosseum'], category: 'landmark', confidence: 0.99, hasContact: true, country: 'IT', lat: 41.8902, lng: 12.4922, street: 'Piazza del Colosseo 1', locality: 'Roma', postcode: '00184' },
  // Low-confidence obscure place that must be dropped by the 600 cut-off:
  { id: 'us-low-conf', name: 'Unverified Corner Stall', category: 'kiosk', confidence: 0.35, hasContact: false, country: 'US', lat: 38.89, lng: -77.02 },
]

describe('POI search from Overture places (#145)', () => {
  it('defines the POI Typesense schema and CDLA-Permissive-2.0 source attribution', () => {
    expect(OVERTURE_PLACES_SOURCE.licence).toBe('CDLA-Permissive-2.0')
    expect(POI_COLLECTION_SCHEMA.defaultSortingField).toBe('importance')
    expect(POI_COLLECTION_SCHEMA.fields.some(f => f.name === 'location' && f.type === 'geopoint')).toBe(true)
    expect(POI_COLLECTION_SCHEMA.fields.some(f => f.name === 'category' && f.type === 'string')).toBe(true)
    expect(overturePlacesSql('s3://overture/places/*', 'US')).toContain('addresses[1].country = \'US\'')
  })

  it('scores POI importance and filters by the memory-budget cut-off', () => {
    const high = poiImportance({ confidence: 0.95, category: 'airport', brand: 'Heathrow', hasContact: true })
    const low = poiImportance({ confidence: 0.35, category: 'kiosk', hasContact: false })
    expect(high).toBeGreaterThanOrEqual(900)
    expect(low).toBeLessThan(400)

    const { documents, total, kept } = filterOverturePlaces(WELL_KNOWN_POIS, 600)
    expect(total).toBe(WELL_KNOWN_POIS.length)
    expect(kept).toBe(WELL_KNOWN_POIS.length - 1)
    expect(documents.some(d => d.display?.name === 'Unverified Corner Stall')).toBe(false)
  })

  it('finds well-known POIs across launch countries with types=poi and retrieves by mhq:poi id', async () => {
    const { documents } = filterOverturePlaces(WELL_KNOWN_POIS, 600)
    const index = new MemoryStreetIndex()
    await index.createRelease('poi-golden')
    await index.import('poi-golden', documents)
    await index.activate('poi-golden')

    const deps = { index, attribution: () => OVERTURE_PLACES_SOURCE.attribution }
    const cfg = { minLength: 2, deadlineMs: 500, candidatesPerHypothesis: 10, probeStreets: 5, maxInterpolationGapMeters: 300 }

    const queries = [
      { q: 'British Museum', country: 'GB', expected: 'British Museum' },
      { q: 'Louvre Museum', country: 'FR', expected: 'Musée du Louvre' },
      { q: 'Brandenburg Gate', country: 'DE', expected: 'Brandenburger Tor' },
      { q: 'CN Tower', country: 'CA', expected: 'CN Tower' },
      { q: 'Rijksmuseum', country: 'NL', expected: 'Rijksmuseum' },
      { q: 'Prado Museum', country: 'ES', expected: 'Museo Nacional del Prado' },
      { q: 'Colosseum', country: 'IT', expected: 'Colosseo' },
      { q: 'Smithsonian', country: 'US', expected: 'Smithsonian National Air and Space Museum' },
    ]

    for (const tc of queries) {
      const res = await suggest({ q: tc.q, params: { countries: [tc.country], types: ['poi'], limit: 5 } }, deps, cfg)
      expect(res.body.results.length, tc.q).toBeGreaterThan(0)
      const top = res.body.results[0]!
      expect(top.placeType).toBe('poi')
      expect(top.properties?.name).toBe(tc.expected)
      expect(top.properties?.category).toBeTruthy()
      expect(top.id?.startsWith('mhq:poi:')).toBe(true)

      const retrieved = await retrieve(top.id!, deps, { maxInterpolationGapMeters: 300 })
      expect(retrieved.body.results).toHaveLength(1)
      expect(retrieved.body.results[0]!.id).toBe(top.id)
      expect(retrieved.body.results[0]!.properties?.name).toBe(tc.expected)
    }
  })

  it('converts Overture POI rows into valid documents with folded alternates', () => {
    const doc = toPoiDocument(WELL_KNOWN_POIS[2]!)
    expect(doc.kind).toBe('poi')
    expect(doc.name).toBe('musee du louvre')
    expect(doc.name_alt).toContain('louvre museum')
    expect(doc.category).toBe('museum')
  })
})
