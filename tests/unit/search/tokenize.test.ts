import { describe, expect, it } from 'bun:test'
import { tokenize } from '../../../app/Search/Query/tokenize'

describe('tokenize', () => {
  it('folds with the shared normalizer', () => {
    expect(tokenize('Hauptstraße 12').tokens.map(t => t.text)).toEqual(['hauptstrasse', '12'])
    expect(tokenize('Кнез Михаилова').tokens.map(t => t.text)).toEqual(['knez', 'mihailova'])
  })

  it('marks the last token as still being typed unless the input ends in whitespace or a comma', () => {
    expect(tokenize('1600 pennsy').tokens.map(t => t.partial)).toEqual([false, true])
    expect(tokenize('1600 pennsy ').tokens.map(t => t.partial)).toEqual([false, false])
    expect(tokenize('1600 pennsy,').endsWithSpace).toBe(true)
    expect(tokenize('').tokens).toEqual([])
  })

  it('keeps commas as segment boundaries', () => {
    const q = tokenize('10 Downing St, London, SW1A 2AA')
    expect(q.segments).toBe(3)
    expect(q.tokens.map(t => t.segment)).toEqual([0, 0, 0, 1, 2, 2])
  })

  it('keeps house-number and postcode compounds whole', () => {
    expect(tokenize('marszalkowska 10/3, 00-950').tokens.map(t => [t.text, t.shape])).toEqual([
      ['marszalkowska', 'word'],
      ['10/3', 'compound'],
      ['00-950', 'compound'],
    ])
    expect(tokenize('L-1009 Luxembourg').tokens[0]).toMatchObject({ text: 'l-1009', shape: 'compound' })
    expect(tokenize('12-14').tokens[0]).toMatchObject({ text: '12-14', shape: 'compound' })
  })

  it('splits hyphenated and dotted words like the normalizer does', () => {
    expect(tokenize('Saint-Jean St.').tokens.map(t => t.text)).toEqual(['saint', 'jean', 'st'])
    expect(tokenize('O\'Connell').tokens.map(t => t.text)).toEqual(['o', 'connell'])
  })

  it('separates the # unit sign', () => {
    expect(tokenize('#4').tokens.map(t => [t.text, t.shape])).toEqual([['#', 'sign'], ['4', 'number']])
  })

  it('records shapes', () => {
    expect(tokenize('221b sw1a 12 baker').tokens.map(t => t.shape)).toEqual(['alnum', 'alnum', 'number', 'word'])
  })
})
