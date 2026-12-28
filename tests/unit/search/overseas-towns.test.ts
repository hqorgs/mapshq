import type { SuggestDeps } from '../../../app/Search/suggest'
import { beforeAll, describe, expect, it } from 'bun:test'
import { placeDocuments } from '../../../app/Data/Places'
import { toSearchDocument } from '../../../app/Data/StreetDocument'
import { partNamesAt } from '../../../app/Data/Territories'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { profileFor } from '../../../app/Search/profiles'
import { suggest } from '../../../app/Search/suggest'
import { sampleDocuments } from '../../fixtures/sample'

const CONFIG = { minLength: 2, deadlineMs: 1500, candidatesPerHypothesis: 20, probeStreets: 10, maxInterpolationGapMeters: 300 }
/** As GeoNames has them: name, its country's code, its first level, people, where. */
const PLACES: Array<[name: string, country: string, admin1: string, population: number, lat: number, lng: number]> = [
  ['Saint-Denis', 'RE', 'RE', 147931, -20.88, 55.45], ['Saint-Denis', 'FR', '11', 111000, 48.93, 2.35], ["Saint-Denis-d'Oléron", 'FR', '75', 1100, 46.03, -1.37],
  ['Saint-Pierre', 'RE', 'RE', 76655, -21.34, 55.47], ['Saint-Pierre', 'FR', '93', 900, 43.3, 5.1], ['Fort-de-France', 'MQ', 'MQ', 89995, 14.6, -61.07],
  ['Cayenne', 'GF', 'GF', 61550, 4.93, -52.33], ['Mariehamn', 'AX', '01', 10682, 60.09, 19.93], ['San Juan', 'PR', '127', 418140, 18.46, -66.1], ['San Juan', 'US', 'TX', 35000, 26.18, -98.15],
]
/** In the registers: country, street, town, state, postcode, the town folded. */
const STREETS: Array<[country: string, street: string, town: string, region: string, postcode: string, folded: string]> = [['FR', 'Route de Balata', 'Fort-de-France', '', '97234', 'fort de france'], ['FR', 'Rue de Paris', 'Saint-Denis', '', '97400', 'st denis'], ['FR', 'Rue de Paris', 'Saint-Denis', '', '93200', 'st denis'], ['FI', 'Ringvägen', 'Mariehamn', '', '22100', 'mariehamn'], ['US', 'Puerto Vallarta Drive', 'San Juan', 'TX', '78589', 'san juan'], ['FR', 'Rue Victor Hugo', 'Fort-de-France', '', '97200', 'fort de france']]
let deps: SuggestDeps

beforeAll(async () => {
  const index = new MemoryStreetIndex()
  await index.createRelease('r')
  const base = sampleDocuments().find(d => d.kind === 'street')!
  const { documents } = placeDocuments(PLACES.map(([name, country, admin1, population, lat, lng], i) => ({ id: i + 1, name, ascii: name, alternates: [], lat, lng, feature: 'PPLA', country, admin1, population, timezone: '' })), new Map([['FR.11', 'Île-de-France'], ['FR.75', 'New Aquitaine'], ['FR.93', "Provence-Alpes-Côte d'Azur"], ['US.TX', 'Texas']]), ['*'], () => 'g')
  await index.import('r', [...documents.map(toSearchDocument), ...STREETS.map(([country, shown, town, region, pc, loc], i) => {
    const { name, alt } = canonicalStreet(shown, profileFor(country)!)
    return { ...base, id: String(100 + i), kind: 'street' as const, country, name, name_alt: alt, locality: [loc], region: [...region ? [region.toLowerCase(), 'texas'] : [], ...partNamesAt(country, pc)], importance: 500_000, location: { lat: 10 + i, lng: 5 }, display: { street: shown, locality: town, region, postcode: pc }, postcodes: [pc] }
  })] as never)
  await index.activate('r')
  deps = { index, store: { lookupStreets: async refs => ({ status: 'ok', release: 'r', streets: refs.map(r => ({ id: String(r.id), found: false as const })) }) }, attribution: () => [] }
})

describe('a town overseas (#419)', () => {
  const ROWS: Array<[typed: string, country: string | null, first: string]> = [
    ['saint-denis réunion', null, 'Saint-Denis, La Réunion'],
    ['saint-denis la réunion', 'FR', 'Saint-Denis, La Réunion'],
    ['saint-pierre la réunion', 'FR', 'Saint-Pierre, La Réunion'],
    ['fort-de-france', 'FR', 'Fort-de-France, Martinique'],
    ['cayenne', null, 'Cayenne, Guyane'],
    ['mariehamn', 'FI', 'Mariehamn, Åland'],
    ['mariehamn åland', null, 'Mariehamn, Åland'],
    ['san juan puerto rico', 'US', 'San Juan, Puerto Rico'],
    ['san juan tx', null, 'San Juan, Texas'],
    ['rue de paris saint-denis réunion', null, 'Rue de Paris, 97400 Saint-Denis'],
    ['rue victor hugo martinique', null, 'Rue Victor Hugo, 97200 Fort-de-France'],
  ]
  for (const [typed, country, first] of ROWS) {
    it(`finds ${typed}`, async () => {
      const { results } = (await suggest({ q: typed, params: { limit: 4, ...country ? { countries: [country] } : {} } as never }, deps, CONFIG)).body
      expect(results[0]?.text).toBe(first)
    })
  }
})
