import type { SuggestDeps } from '../../../app/Search/suggest'
import { beforeAll, describe, expect, it } from 'bun:test'
import { canadianRoadForms, isCanadianRoadKind } from '../../../app/Search/canadianRoads'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { foldText } from '../../../app/Search/normalize'
import { isRoadKind, numberedRoadForms } from '../../../app/Search/numberedRoads'
import { profileFor } from '../../../app/Search/profiles'
import { buildHypotheses } from '../../../app/Search/Query/hypotheses'
import { suggest } from '../../../app/Search/suggest'
import { sampleDocuments } from '../../fixtures/sample'

/** Roads asked for by their number, which is no house number (#411). */

const CONFIG = { minLength: 2, deadlineMs: 1500, candidatesPerHypothesis: 20, probeStreets: 10, maxInterpolationGapMeters: 300 }
let deps: SuggestDeps

/** In the register: country, street, town, region, importance. */
const ROADS: Array<[country: string, street: string, town: string, region: string, importance: number]> = [
  ['US', 'Ranch Road 620', 'Austin', 'TX', 300_000],
  ['US', 'Ranch Road 2222', 'Austin', 'TX', 400_000],
  ['US', 'Austin Highlands Boulevard', 'Austin', 'TX', 500_000],
  ['US', 'Township Road 542', 'Ashland', 'OH', 100_000],
  ['US', 'Township Road 378', 'Ashland', 'OH', 300_000],
  ['US', 'Dinner Bell Ohiopyle Road', 'Farmington', 'PA', 300_000],
  ['US', 'County Road 210 W', 'Saint Augustine', 'FL', 200_000],
  ['US', 'County Road 13 S', 'Saint Augustine', 'FL', 400_000],
  ['US', 'US Highway 60', 'Lakeland', 'FL', 200_000],
  ['US', 'US Highway 92 E', 'Lakeland', 'FL', 400_000],
  ['CA', 'Highway 6 E', 'Nakusp', 'BC', 200_000],
  ['CA', 'Highway 6', 'Nakusp', 'BC', 200_000],
  ['CA', 'Highway 23', 'Nakusp', 'BC', 400_000],
  ['CA', 'Highway 7 E', 'Markham', 'ON', 200_000],
  ['CA', 'Highway 48', 'Markham', 'ON', 400_000],
]

beforeAll(async () => {
  const index = new MemoryStreetIndex()
  const base = sampleDocuments().find(d => d.kind === 'street')!
  await index.createRelease('roads')
  await index.import('roads', ROADS.map(([country, shown, town, region, importance], i) => {
    const { name, alt } = canonicalStreet(shown, profileFor(country)!)
    const forms = country === 'US' ? numberedRoadForms(name, region) : canadianRoadForms(name, region)
    return { ...base, id: String(i + 1), kind: 'street' as const, country, name, name_alt: [...new Set([...alt, ...forms])], locality: [foldText(town)], region: [region.toLowerCase(), foldText(profileFor(country)!.regions[region]!)], postcodes: [], importance, location: { lat: 40 + i / 10, lng: -90 }, display: { street: shown, locality: town, region } }
  }))
  await index.activate('roads')
  deps = { index, store: { lookupStreets: async refs => ({ status: 'ok', release: 'roads', streets: refs.map(r => ({ id: String(r.id), found: false as const })) }) }, attribution: sources => sources.join('; ') } as SuggestDeps
})

describe('a road asked for by its number (#411)', () => {
  const ROWS: Array<[typed: string, country: string, street: string]> = [
    ['rm 620 austin', 'US', 'Ranch Road 620'],
    ['ranch road 620 austin', 'US', 'Ranch Road 620'],
    ['ranch to market road 620 austin', 'US', 'Ranch Road 620'],
    ['township road 542 ohio', 'US', 'Township Road 542'],
    ['twp rd 542 oh', 'US', 'Township Road 542'],
    ['county road 210 st augustine', 'US', 'County Road 210 W'],
    ['cr 210 st augustine', 'US', 'County Road 210 W'],
    ['us 60 lakeland', 'US', 'US Highway 60'],
    ['highway 60 lakeland fl', 'US', 'US Highway 60'],
    ['highway 6 nakusp', 'CA', 'Highway 6'],
    ['hwy 6 nakusp bc', 'CA', 'Highway 6'],
    ['highway 6 e nakusp', 'CA', 'Highway 6 E'],
    ['highway 7 markham', 'CA', 'Highway 7 E'],
  ]
  for (const [typed, country, street] of ROWS) {
    it(`finds ${typed}`, async () => {
      const { results } = (await suggest({ q: typed, params: { countries: [country], limit: 5 } as never }, deps, CONFIG)).body
      expect(results[0]?.id).toBe(`mhq:street:${ROADS.findIndex(road => road[1] === street) + 1}`)
    })
  }

  it('reads the house before the road', () => {
    for (const [typed, number, text] of [['1200 rm 620 austin', '1200', 'rm 620 austin'], ['100 county road 210 w', '100', 'county rd 210 w']] as const) {
      const [first] = buildHypotheses(typed, { countries: ['US'] })
      expect(first!.houseNumber).toEqual({ number, suffix: '' })
      expect(first!.search.text).toBe(text)
    }
  })

  it('leaves a room and a house number typed last alone', () => {
    for (const [typed, number, unit] of [['100 main st rm 620 austin', '100', '620'], ['rm 5 100 main st austin', '100', '5'], ['rm 5 main st austin', undefined, '5'], ['main st 100 austin', '100', undefined]] as const) {
      const [first] = buildHypotheses(typed, { countries: ['US'] })
      expect(first!.houseNumber?.number).toBe(number)
      expect(first!.unit?.value).toBe(unit)
      expect(first!.search.text).toBe('main st austin')
    }
  })

  it('knows a kind of road from a street', () => {
    for (const kind of ['county rd', 'old us hwy', 'n county rd', 'rm', 'texas hwy', 'tx', 'i'])
      expect(isRoadKind(kind.split(' '))).toBe(true)
    for (const street of ['main st', 'oak rd', 'park ave', 'old', 'texas', 'co', ''])
      expect(isRoadKind(street.split(' '))).toBe(false)
    for (const kind of ['hwy', 'range rd', 'on', 'on hwy', 'grey county rd', 'rang'])
      expect(isCanadianRoadKind(kind.split(' '))).toBe(true)
    for (const street of ['main st', 'rue', 'oak rd', ''])
      expect(isCanadianRoadKind(street.split(' '))).toBe(false)
  })
})
