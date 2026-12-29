import { describe, expect, it } from 'bun:test'
import { asRead } from '../../../app/Search/Query/closingRegion'
import { buildHypotheses } from '../../../app/Search/Query/hypotheses'

const read = (q: string, countries?: string[]): string => buildHypotheses(q, { countries })[0]!.search.text

describe('the region that closes an address (#455)', () => {
  it('leaves out the code of an Italian province', () => {
    for (const [q, text] of [
      ['Via Dante 5, 20123 Milano MI', 'via dante 20123 milano'], ['via dante 5 milano mi', 'via dante milano'], ['VIA DANTE 5 20123 MILANO MI', 'via dante 20123 milano'],
      ['Milano (MI)', 'milano'], ['milano mi', 'milano'], ['milan mi', 'milan'], ['reggio calabria rc', 'reggio calabria'], ['l\'aquila aq', 'l aquila'],
      ['Via Roma 3, Sesto San Giovanni (MI)', 'via roma sesto san giovanni'], ['Sesto San Giovanni MI', 'sesto san giovanni'], ['via dante 5 milano mi italia', 'via dante milano'],
    ] as const)
      expect([q, read(q, ['IT'])]).toEqual([q, text])
    expect(read('Via Dante 5, 20123 Milano MI')).toBe('via dante 20123 milano')
    expect(read('torino to')).toBe('torino')
  })

  it('keeps two letters that may begin a word', () => {
    for (const q of ['via roma 5 san pi', 'via roma 5 santa ma', 'via milano mi', 'via roma mi', 'san pi', 'Via Roma (MI)', 'corso como co'])
      expect([q, read(q, ['IT']).split(' ').at(-1)!]).toEqual([q, q.toLowerCase().replace(/[()]/g, '').split(' ').at(-1)!])
    // A town in Tennessee, not one in the province of Trento.
    expect(read('Paris TN')).toBe('paris tn')
    expect(read('Ann Arbor MI', ['US'])).toBe('ann arbor mi')
    expect(read('buchs ag', ['CH'])).toBe('buchs ag')
  })

  it('reads an American state and a Canadian province with dots', () => {
    for (const [q, country, text] of [
      ['washington d.c.', 'US', 'washington dc'], ['Washington, D.C. 20001', 'US', 'washington dc 20001'], ['new york n.y.', 'US', 'new york ny'], ['new york, N. Y.', 'US', 'new york ny'],
      ['12 main st charleston s.c.', 'US', 'main st charleston sc'], ['vancouver b.c.', 'CA', 'vancouver bc'], ['halifax n.s.', 'CA', 'halifax ns'],
    ] as const)
      expect([q, read(q, [country])]).toEqual([q, text])
    expect(read('washington d.c.')).toBe('washington dc')
    // Letters without dots, a point of the compass, and another country.
    expect(read('main st s c', ['US'])).not.toContain('sc')
    expect(read('12 5th st n.e.', ['US'])).not.toMatch(/ ne$/)
    expect(read('calle 5 c.a.', ['ES'])).not.toMatch(/ ca$/)
  })

  it('gives the ranking the same words', () => {
    expect(asRead('milano mi', { typed: 'mi', read: '' })).toBe('milano')
    expect(asRead('via dante 5 milano mi italia', { typed: 'mi', read: '' })).toBe('via dante 5 milano italia')
    expect(asRead('washington d c 20001', { typed: 'd c', read: 'dc' })).toBe('washington dc 20001')
    expect(asRead('milano', undefined)).toBe('milano')
  })
})
