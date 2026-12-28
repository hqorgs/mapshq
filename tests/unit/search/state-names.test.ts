import { describe, expect, it } from 'bun:test'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { foldText } from '../../../app/Search/normalize'
import { profileFor } from '../../../app/Search/profiles'
import { buildHypotheses, withRegionCode } from '../../../app/Search/Query/hypotheses'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../../app/Search/suggest'
import { sampleDocuments } from '../../fixtures/sample'

/** American and Canadian streets are filed under the code of their state, and people write its name (#442). */

const CONFIG = { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 2000 }
const read = (q: string, country = 'US') => buildHypotheses(q, { countries: [country] })[0]!.search.text

describe('a state by its name', () => {
  it('is its code where a street is typed', () => {
    expect(read('township road 542 ohio')).toBe('township rd 542 oh')
    expect(read('elm street columbus, ohio 43004')).toBe('elm st columbus oh 43004')
    expect(read('100 main salem oregon')).toBe('main salem or')
    expect(read('oak street wheeling west virginia')).toBe('oak st wheeling wv')
    expect(read('main street california maryland')).toBe('main st california md')
    expect(read('elm street topeka kansas')).toBe('elm st topeka ks')
    expect(read('granville street british columbia', 'CA')).toBe('granville st bc')
  })

  it('stays as it is for a town, a street called by it, and where it is a town as well', () => {
    for (const q of ['cedar falls iowa', 'ohio st chicago', '100 e virginia', 'main st buffalo new york', 'main st kansas city', 'philadelphia st indiana pa'])
      expect(read(q)).toBe(q.replace(/^100 /, ''))
    expect(read('rizal street cebu city central visayas', 'PH')).toBe('rizal st cebu city central visayas')
  })

  it('is asked for by its code when nothing has all the words', () => {
    expect(withRegionCode('main st buffalo new york', 'US')).toBe('main st buffalo ny')
    expect(withRegionCode('elm st boston mass', 'US')).toBe('elm st boston ma')
    expect(withRegionCode('oak st wheeling w virginia', 'US')).toBe('oak st wheeling wv')
    expect(withRegionCode('rue saint jean quebec', 'CA')).toBe('rue saint jean qc')
    // Mississippi or Missouri, a town alone, and a country without such codes.
    expect(withRegionCode('elm st jackson miss', 'US')).toBeUndefined()
    expect(withRegionCode('columbus ohio', 'US')).toBeUndefined()
    expect(withRegionCode('ohio', 'US')).toBeUndefined()
    expect(withRegionCode('calle sol iowa', 'ES')).toBeUndefined()
  })

  it('answers the street in that state, not a more important one elsewhere', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, shown: string, town: string, state: string, importance = 500_000) => {
      const { name, alt } = canonicalStreet(shown, profileFor('US')!)
      return { ...base, id, name, name_alt: alt, country: 'US', locality: [foldText(town)], region: [state.toLowerCase()], postcodes: [], importance, display: { street: shown, locality: town, region: state } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('states')
    await index.import('states', [
      street('9921', 'Elm Street', 'Columbus', 'OH'), street('9922', 'Elm Street', 'Columbus', 'KS', 900_000),
      street('9923', 'Broadway', 'Portland', 'OR'), street('9924', 'Broadway', 'Portland', 'ME', 900_000),
      street('9925', 'Main Street', 'Buffalo', 'NY'), street('9926', 'Main Street', 'Buffalo', 'WY', 900_000),
      street('9927', 'Broadway', 'New York', 'NY'), street('9928', 'Broadway', 'Albany', 'NY', 900_000),
    ])
    await index.activate('states')
    const first = async (q: string) => (await suggest({ q, params: { limit: 5, countries: ['US'] } }, { index, store: null, attribution: () => '' }, CONFIG)).body.results[0]?.id
    for (const [q, id] of [['elm street columbus ohio', '9921'], ['broadway portland oregon', '9923'], ['main street buffalo new york', '9925'], ['broadway new york', '9927']] as const)
      expect([q, await first(q)]).toEqual([q, `mhq:street:${id}`])
  })
})
