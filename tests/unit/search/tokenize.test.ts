import { describe, expect, it } from 'bun:test'
import { tokenize } from '../../../app/Search/Query/tokenize'

describe('tokenize', () => {
  it('ends a part of an address at a semicolon and a line break like at a comma (#440)', () => {
    const segmentsOf = (q: string) => tokenize(q).tokens.map(token => token.segment)
    for (const q of ['Hauptstr. 5; 50667 Köln', 'Hauptstr. 5\n50667 Köln', 'Hauptstr. 5\r\n50667 Köln'])
      expect(segmentsOf(q)).toEqual(segmentsOf('Hauptstr. 5, 50667 Köln'))
    expect(tokenize('Hauptstr. 5;').tokens.at(-1)!.partial).toBe(false)
  })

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

  it('leaves out the flats that a register lists in brackets at the house number', () => {
    const text = (q: string) => tokenize(q).tokens.map(t => t.text).join(' ')
    expect(text('Calle Porfirio Díaz 104(204,304,404), 40030 Iguala')).toBe('calle porfirio diaz 104 40030 iguala')
    expect(tokenize('Calle Porfirio Díaz 104(204,304,404), 40030 Iguala').segments).toBe(2)
    expect(text('Cerrada Fray Pedro de Gante 1040(1040-1, 1040-2) 88240 Nuevo Laredo')).toBe('cerrada fray pedro de gante 1040 88240 nuevo laredo')
    // While they are typed.
    for (const typed of ['(204', '(204,', '(204, 30', '(204,304)'])
      expect(text(`Calle Porfirio Díaz 104${typed}`)).toBe('calle porfirio diaz 104')
    // Words in brackets are a part of the name, and so is a number after one.
    expect(text('Kempten (Allgäu)')).toBe('kempten allgau')
    expect(text('Ruta (40) Salta')).toBe('ruta 40 salta')
    const began = performance.now()
    tokenize(`1(1${' ,'.repeat(5000)}x`)
    expect(performance.now() - began).toBeLessThan(500)
  })

  it('reads a dash before a numbered street as the end of the house number', () => {
    const text = (q: string) => tokenize(q).tokens.map(t => t.text).join(' ')
    expect(text('618-10 Street, Calgary')).toBe('618 10 street calgary')
    expect(text('618-10 Street NW Calgary')).toBe('618 10 street nw calgary')
    expect(text('17115-100th Ave NW, Edmonton')).toBe('17115 100th ave nw edmonton')
    expect(text('618-10 Street')).toBe('618 10 street')
    // A range, a unit or a hyphened number before a street with a name of its own.
    for (const typed of ['5-7 rue Principale, Gatineau', '5-7 avenue Foch', '1-3 Street Lane, Leeds', '5-7 St Georges Ave', '201-391 av Brochu', '37-06 75 St, Queens', '5-7 av E Zola', '5-7 st'])
      expect(tokenize(typed).tokens[0].text).toBe(typed.split(' ')[0])
  })
})
