import { describe, expect, it } from 'bun:test'
import { otherSpellings } from '../../../app/Search/shortWords'
import { buildHypotheses } from '../../../app/Search/Query/hypotheses'

/** Real addresses whose house number was taken for something else, or something else for it (#411). */
describe('house numbers in real addresses (#411)', () => {
  const ROWS: Array<[typed: string, country: string, text: string, number: string | undefined, unit?: string]> = [
    // The first part of a Portuguese postcode, alone after the number.
    ['R. Dom Afonso Henriques 57 4540, Arouca', 'PT', 'rua dom afonso henriques 4540 arouca', '57'],
    ['Damrak 1 1012 Amsterdam', 'NL', 'damrak 1012 amsterdam', '1'],
    // A flat or a lot written to a number, and the cross streets.
    ['Av Hidalgo 3417-Loc 212, Monterrey', 'MX', 'ave hidalgo monterrey', '3417', '212'],
    ['Calle Cayetano Andrade Mz-49 Lt-409, Leon', 'MX', 'calle cayetano andrade leon', 'mz 49 lote 409'],
    ['C. 20 221, entre Calle 25, Mérida', 'MX', 'calle 20 merida', '221'],
    ['Calle 60 491 entre 59 y 61, Mérida', 'MX', 'calle 60 merida', '491'],
    ['Calle Entre Ríos 5, Mérida', 'MX', 'calle entre rios merida', '5'],
    // A shop by its letter or its side, and Bucharest's sectors.
    ['Rua Augusta 24 loja A, Lisboa', 'PT', 'rua augusta lisboa', '24', 'lj a'],
    ['Rua Augusta 24 lj esq lisboa', 'PT', 'rua augusta lisboa', '24', 'lj esq'],
    ['Rua Augusta 24 casa branca lisboa', 'PT', 'rua augusta casa branca lisboa', '24'],
    ['Str. Dristorului 91-95, Sector 3, București', 'RO', 'str dristorului bucuresti', '91-95'],
    // A street that a short type opens after the way in.
    ['Entrada por Río Guadarrama, C. Río Mesa, 1, Loc 17', 'ES', 'entrada por rio guadarrama calle rio mesa', '1', '17'],
    // The word for the number, and what extends it.
    ['Hlavná č. 12, Košice', 'SK', 'hlavna kosice', '12'],
    ['Slovenska cesta št. 12, Ljubljana', 'SI', 'slovenska cesta ljubljana', '12'],
    ['Str. Republicii 3 bis, Tecuci', 'RO', 'str republicii tecuci', '3bis'],
    ['Kralja Petra I br. 9, Смедерево', 'RS', 'kralja petra i smederevo', '9'],
    ['Ilica br. 5, Zagreb', 'HR', 'ilica zagreb', '5'],
    // Numbers by the distance from a county's lines.
    ['N2676 Curtis Mill Rd, Jefferson', 'US', 'curtis mill rd jefferson', 'n2676'],
    ['W156N8480 Pilgrim Rd, Menomonee Falls', 'US', 'pilgrim rd menomonee falls', 'w156n8480'],
    ['G-4127 Saginaw St, Burton', 'US', 'saginaw st burton', 'g-4127'],
    ['N 5th St, Milwaukee', 'US', 'n 5th st milwaukee', undefined],
    // A town, not a suite.
    ['22006 State Hwy 32, Ste Genevieve', 'US', 'state hwy 32 ste genevieve', '22006'],
    ['100 Main St Ste 200, Sault Ste Marie', 'US', 'main st sault ste marie', '100', '200'],
    ['100 Main St Ste B, Wilson', 'US', 'main st wilson', '100', 'b'],
  ]
  for (const [typed, country, text, number, unit] of ROWS) {
    it(`reads ${typed}`, () => {
      const [first] = buildHypotheses(typed, { countries: [country] })
      expect(first!.search.text).toBe(text)
      expect(first!.houseNumber ? `${first!.houseNumber.number}${first!.houseNumber.suffix}` : undefined).toBe(number)
      expect(first!.unit?.value).toBe(unit)
    })
  }

  it('reads a flat alone in every country that numbers its roads', () => {
    for (const country of ['US', 'CA', 'MX']) {
      for (const typed of ['apt 4b', 'apt', '4b', '#4', 'ste', 'entre', 'unit 5,', 'n2676'])
        expect(() => buildHypotheses(typed, { countries: [country] })).not.toThrow()
    }
  })

  it('writes out the words Romania, Hungary, Greece and the United States shorten', () => {
    expect(otherSpellings('str sf ioan romanul dorohoi', 'RO', false)[0]).toBe('str sfantul ioan romanul dorohoi')
    expect(otherSpellings('str sf varvara moldova noua', 'RO', false)).toContain('str sfanta varvara moldova noua')
    expect(otherSpellings('jokai mor ltp hajmasker', 'HU', false)).toContain('jokai mor lakotelep hajmasker')
    expect(otherSpellings('agiou dimitriou kifisia', 'GR', false)).toContain('ag dimitriou kifisia')
    expect(otherSpellings('lk rnch rd hulett', 'US', false)[0]).toBe('lake ranch rd hulett')
  })

  it('writes a date in a street the three ways Italy does', () => {
    expect(otherSpellings('via 24 maggio bari', 'IT', false)).toEqual(['via xxiv maggio bari', 'via ventiquattro maggio bari'])
    expect(otherSpellings('via xxiv maggio bari', 'IT', false)).toEqual(['via 24 maggio bari', 'via ventiquattro maggio bari'])
    expect(otherSpellings('via ventiquattro maggio bari', 'IT', false)).toEqual(['via xxiv maggio bari', 'via 24 maggio bari'])
    expect(otherSpellings('via maggio 24 firenze', 'IT', false)).toEqual([])
  })
})
