import type { SuggestDeps } from '../../../app/Search/suggest'
import { beforeAll, describe, expect, it } from 'bun:test'
import { placeDocuments } from '../../../app/Data/Places'
import { toSearchDocument } from '../../../app/Data/StreetDocument'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { profileFor } from '../../../app/Search/profiles'
import { suggest } from '../../../app/Search/suggest'
import { sampleDocuments } from '../../fixtures/sample'

const CONFIG = { minLength: 2, deadlineMs: 1500, candidatesPerHypothesis: 20, probeStreets: 10, maxInterpolationGapMeters: 300 }
/** As GeoNames has them, with the names a place is found by itself. */
const PLACES: Array<[name: string, country: string, population: number, lat: number, lng: number, alternates: string[]]> = [
  ['Galway', 'IE', 85910, 53.27, -9.05, ['Gaillimh']], ['Genève', 'CH', 183981, 46.2, 6.15, ['Genf']], ['Subotica', 'RS', 105681, 46.1, 19.67, ['Szabadka']],
  ['Košice', 'SK', 236563, 48.71, 21.26, ['Kassa']], ['Cluj-Napoca', 'RO', 316748, 46.77, 23.6, ['Kolozsvár', 'Klausenburg']],
]
/** The same street in a larger town first, which wins where the town typed is not understood. */
const STREETS: Array<[country: string, street: string, town: string, folded: string, postcode: string]> = [
  ['IE', 'William Street', 'Limerick', 'limerick', ''], ['IE', 'William Street', 'Galway', 'galway', ''], ['IE', 'Galway Road', 'Tuam', 'tuam', ''],
  ['CH', 'Rue du Rhône', 'Martigny', 'martigny', '1920'], ['CH', 'Rue du Rhône', 'Genève', 'geneve', '1204'], ['CH', 'Genferstrasse', 'Zürich', 'zurich', '8002'],
  ['RS', 'Korzo', 'Kikinda', 'kikinda', '23300'], ['RS', 'Korzo', 'Subotica', 'subotica', '24000'],
  ['SK', 'Hlavná', 'Prešov', 'presov', '080 01'], ['SK', 'Hlavná', 'Košice', 'kosice', '040 01'],
  ['RO', 'Strada Memorandumului', 'Dej', 'dej', '405200'], ['RO', 'Strada Memorandumului', 'Cluj-Napoca', 'cluj napoca', '400114'],
]
let deps: SuggestDeps

beforeAll(async () => {
  const index = new MemoryStreetIndex()
  await index.createRelease('r')
  const base = sampleDocuments().find(d => d.kind === 'street')!
  const { documents } = placeDocuments(PLACES.map(([name, country, population, lat, lng, alternates], i) => ({ id: i + 1, name, ascii: name, alternates, lat, lng, feature: 'PPLA', country, admin1: '00', population, timezone: '' })), new Map(), ['*'], () => 'g')
  await index.import('r', [...documents.map(toSearchDocument), ...STREETS.map(([country, shown, town, folded, postcode], i) => {
    const { name, alt } = canonicalStreet(shown, profileFor(country)!)
    return { ...base, id: String(100 + i), kind: 'street' as const, country, name, name_alt: alt, locality: [folded], region: [], postcodes: postcode ? [postcode.replace(' ', '')] : [], importance: 900_000 - i * 10_000, display: { street: shown, locality: town, region: '', postcode } }
  })] as never)
  await index.activate('r')
  deps = { index, store: { lookupStreets: async refs => ({ status: 'ok', release: 'r', streets: refs.map(r => ({ id: String(r.id), found: false as const })) }) }, attribution: () => [] }
})

describe('a town written in another language (#424)', () => {
  const ROWS: Array<[typed: string, country: string, street: string, town: string]> = [
    ['24 william st gaillimh', 'IE', 'William Street', 'Galway'],
    ['rue du rhone 1 genf', 'CH', 'Rue du Rhône', 'Genève'],
    ['korzo 1 szabadka', 'RS', 'Korzo', 'Subotica'],
    ['hlavna 1 kassa', 'SK', 'Hlavná', 'Košice'],
    ['strada memorandumului kolozsvár', 'RO', 'Strada Memorandumului', 'Cluj-Napoca'],
    ['strada memorandumului klausenburg', 'RO', 'Strada Memorandumului', 'Cluj-Napoca'],
    // As before: the register's own name, and a street called after a town.
    ['william street galway', 'IE', 'William Street', 'Galway'],
    ['galway road tuam', 'IE', 'Galway Road', 'Tuam'],
    ['genferstrasse zürich', 'CH', 'Genferstrasse', 'Zürich'],
  ]
  for (const [typed, country, street, town] of ROWS) {
    it(`finds ${typed}`, async () => {
      const { results } = (await suggest({ q: typed, params: { limit: 4, countries: [country] } as never }, deps, CONFIG)).body
      expect(results.map(result => result.text)[0]).toContain(street)
      expect(results[0]?.text).toContain(town)
    })
  }
})
