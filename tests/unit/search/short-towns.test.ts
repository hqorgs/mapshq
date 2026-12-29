import { beforeAll, describe, expect, it } from 'bun:test'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { foldText } from '../../../app/Search/normalize'
import { profileFor } from '../../../app/Search/profiles'
import { asRead } from '../../../app/Search/Query/closingRegion'
import { buildHypotheses } from '../../../app/Search/Query/hypotheses'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../../app/Search/suggest'
import { sampleDocuments } from '../../fixtures/sample'

const reading = (q: string, countries?: string[]) => buildHypotheses(q, { countries })[0]!
const read = (q: string, countries?: string[]): string => reading(q, countries).search.text

describe('the short name of a big city (#461)', () => {
  it('is read as the town', () => {
    for (const [q, country, text] of [
      ['sthlm', 'SE', 'stockholm'], ['kbh ', 'DK', 'kobenhavn'], ['Vesterbrogade 1 Kbh', 'DK', 'vesterbro gata kobenhavn'], ['nørrebrogade kbh n', 'DK', 'norrebro gata kobenhavn n'],
      ['zeil 1 ffm', 'DE', 'zeil frankfurt am main'], ['zeil 1, 60313 FFM', 'DE', 'zeil 60313 frankfurt am main'], ['avenida juarez 5 gdl', 'MX', 'ave juarez guadalajara'],
      ['coolsingel 40 r\'dam', 'NL', 'coolsingel rotterdam'], ['damrak a’dam', 'NL', 'damrak amsterdam'], ['new street b\'ham', 'GB', 'new st birmingham'],
    ] as const)
      expect([q, read(q, [country])]).toEqual([q, text])
    expect(reading('coolsingel 40 r\'dam', ['NL']).houseNumber).toEqual({ number: '40', suffix: '' })
    expect(read('sthlm')).toBe('stockholm')
  })

  it('stays as typed where the letters mean something else', () => {
    // Another country's, two letters of any country, no apostrophe, and a name that goes on behind it.
    for (const [q, countries] of [['kbh', ['SE']], ['lx', undefined], ['ffm strasse berlin', ['DE']], ['tre', ['FI']], ['100 philly', ['US']]] as const)
      expect(read(q, countries && [...countries]), q).toStartWith(q.split(' ')[0] === '100' ? 'philly' : q.split(' ')[0]!)
    expect(read('straat a dam', ['NL'])).not.toContain('amsterdam')
  })

  it('gives the ranking the same words', () => {
    expect(asRead('sthlm', { typed: 'sthlm', read: 'stockholm' })).toBe('stockholm')
    expect(asRead('coolsingel 40 r dam', { typed: 'r dam', read: 'rotterdam' })).toBe('coolsingel 40 rotterdam')
  })

  describe('finds', () => {
    const index = new MemoryStreetIndex()
    beforeAll(async () => {
      const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
      const doc = (id: string, kind: 'street' | 'place', shown: string, town: string, country: string) => {
        const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor(country)!) : { name: foldText(shown), alt: [] }
        return { ...base, id, kind, name, name_alt: alt, country, locality: [foldText(town)], region: [], postcodes: [], importance: 500_000 + (id === '9983' ? 100_000 : 0), addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: shown } : {}) } }
      }
      await index.createRelease('short')
      await index.import('short', [
        doc('9981', 'place', 'Stockholm', 'Stockholm', 'SE'), doc('9982', 'street', 'Zeil', 'Frankfurt am Main', 'DE'), doc('9983', 'street', 'Zeil', 'Sinntal', 'DE'),
        doc('9984', 'street', 'Coolsingel', 'Rotterdam', 'NL'), doc('9985', 'place', 'Amsterdam', 'Amsterdam', 'NL'),
      ])
      await index.activate('short')
    })
    for (const [q, country, id] of [['sthlm', 'SE', 'place:9981'], ['zeil ffm', 'DE', 'street:9982'], ['coolsingel r\'dam', 'NL', 'street:9984']] as const) {
      it(q, async () => {
        const { results } = (await suggest({ q, params: { limit: 4, countries: [country] } as never }, { index, store: null, attribution: () => '' }, { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 2000 })).body
        expect(results[0]?.id).toBe(`mhq:${id}`)
      })
    }
  })
})
