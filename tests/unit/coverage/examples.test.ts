import type { GoldenRow, GoldenSearch } from '../../../app/Search/golden'
import { afterEach, describe, expect, it } from 'bun:test'
import { clearCountryExamples, countryExamples, MAX_EXAMPLES } from '../../../app/Coverage/examples'
import { goldenRowsFor } from '../../../app/Search/goldenSearch'
import { setAddressStore } from '../../../app/Search/runtime'

const row = (q: string, extra: Partial<GoldenRow> = {}): GoldenRow => ({ q, class: 'clean', country: 'FR', expectText: q.toUpperCase(), ...extra })

/** Answers each query with its upper-case form first, except the ones listed as misses. */
function engine(misses: string[] = [], calls: string[] = []): GoldenSearch {
  return async ({ q, proximity, countries }) => {
    calls.push(q)
    if (proximity || countries) throw new Error('examples are run as typed, without proximity or countries')
    return misses.includes(q) ? [{ text: 'somewhere else' }, { text: q.toUpperCase() }] : [{ text: q.toUpperCase() }]
  }
}

describe('example queries on a coverage page (#128)', () => {
  afterEach(() => {
    clearCountryExamples()
    setAddressStore(null, null)
  })

  it('offers only queries whose expected result comes first', async () => {
    setAddressStore(null, { id: 'ex-1', sources: new Set() })
    const examples = await countryExamples('FR', engine(['b']), [row('a'), row('b'), row('c')])
    expect(examples).toEqual([{ q: 'a', result: 'A' }, { q: 'c', result: 'C' }])
  })

  it('leaves out rows that only work with a proximity point or a country filter', async () => {
    setAddressStore(null, { id: 'ex-2', sources: new Set() })
    const rows = [row('near', { proximity: { lat: 1, lng: 2 } }), row('filtered', { countries: ['FR'] }), row('plain')]
    expect(await countryExamples('FR', engine(), rows)).toEqual([{ q: 'plain', result: 'PLAIN' }])
  })

  it(`stops at ${MAX_EXAMPLES}`, async () => {
    setAddressStore(null, { id: 'ex-3', sources: new Set() })
    const calls: string[] = []
    const rows = Array.from({ length: 12 }, (_, i) => row(`q${i}`))
    expect(await countryExamples('FR', engine([], calls), rows)).toHaveLength(MAX_EXAMPLES)
    expect(calls).toHaveLength(MAX_EXAMPLES)
  })

  it('runs once per release, and again after a swap', async () => {
    const calls: string[] = []
    setAddressStore(null, { id: 'ex-4', sources: new Set() })
    await countryExamples('FR', engine([], calls), [row('a')])
    await countryExamples('fr', engine([], calls), [row('a')])
    expect(calls).toEqual(['a'])
    setAddressStore(null, { id: 'ex-5', sources: new Set() })
    await countryExamples('FR', engine([], calls), [row('a')])
    expect(calls).toEqual(['a', 'a'])
  })

  it('offers nothing when no release is live, and nothing rather than an error when the engine fails', async () => {
    setAddressStore(null, null)
    expect(await countryExamples('FR', engine(), [row('a')])).toEqual([])
    setAddressStore(null, { id: 'ex-6', sources: new Set() })
    const broken: GoldenSearch = async () => { throw new Error('engine down') }
    expect(await countryExamples('FR', broken, [row('a')])).toEqual([])
  })

  it('reads the clean golden rows of one country, pinned first, without duplicates', () => {
    const rows = goldenRowsFor('fr')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every(r => r.country === 'FR' && r.class === 'clean')).toBe(true)
    expect(rows[0]!.pinned).toBe(true)
    expect(new Set(rows.map(r => r.q)).size).toBe(rows.length)
  })
})
