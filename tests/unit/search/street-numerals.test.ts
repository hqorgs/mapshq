import { describe, expect, it } from 'bun:test'
import { foldText } from '../../../app/Search/normalize'
import { profileFor } from '../../../app/Search/profiles'
import { buildHypotheses } from '../../../app/Search/Query/hypotheses'
import { otherNumeral, romanOf } from '../../../app/Search/streetNumerals'

/** Numbers inside a street's name: dates, kings and popes (#279). */

const first = (country: string, q: string) => {
  const { search, houseNumber } = buildHypotheses(q, { countries: [country] })[0]!
  return [search.text, houseNumber ? houseNumber.number + houseNumber.suffix : null]
}
const other = (country: string, text: string) => otherNumeral(text, profileFor(country)!)

describe('a date in a street\'s name', () => {
  it('is not a house number', () => {
    expect(first('PL', 'ul. 3 maja katowice')).toEqual(['3 maja katowice', null])
    expect(first('PL', '11 listopada warszawa')).toEqual(['11 listopada warszawa', null])
    expect(first('DE', 'platz des 18. märz berlin')).toEqual(['pl des 18 marz berlin', null])
    expect(first('IT', 'via 4 novembre roma')).toEqual(['via 4 novembre roma', null])
    expect(first('FR', 'rue du 8 mai 1945 lyon')).toEqual(['rue du 8 mai 1945 lyon', null])
    expect(first('ES', 'calle 2 de mayo madrid')).toEqual(['calle 2 mayo madrid', null])
    expect(first('CZ', '17. listopadu praha')).toEqual(['17 listopadu praha', null])
  })

  it('leaves the house number beside it alone', () => {
    expect(first('PL', 'ul. 3 maja 10 katowice')).toEqual(['3 maja katowice', '10'])
    expect(first('IT', 'via 4 novembre 10 roma')).toEqual(['via 4 novembre roma', '10'])
    expect(first('FR', '10 rue du 8 mai 1945 lyon')).toEqual(['rue du 8 mai 1945 lyon', '10'])
    expect(first('DE', 'straße des 17. juni 135 berlin')).toEqual(['str des 17 juni berlin', '135'])
    // A town after a comma is not the month, a number too large is no day, and a year needs its date.
    expect(first('DE', 'hauptstraße 5, mai')[1]).toBe('5')
    expect(first('IT', 'via maggio 40 firenze')[1]).toBe('40')
    expect(first('IT', 'via maggio 1945 firenze')[1]).toBe('1945')
  })

  it('has another spelling in Italy, France and Spain', () => {
    for (const written of ['iv', '4'])
      expect(other('IT', `via ${written} novembre roma`)).toBe('via quattro novembre roma')
    expect(other('IT', 'via quattro novembre roma')).toBe('via iv novembre roma')
    expect(other('IT', 'pl 1 maggio udine')).toBe('pl primo maggio udine')
    expect(other('FR', 'rue du 4 septembre paris')).toBe('rue du quatre septembre paris')
    expect(other('FR', 'rue du vingt deux novembre')).toBe('rue du 22 novembre')
    expect(other('FR', 'rue du premier mai')).toBe('rue du 1er mai')
    expect(other('FR', 'rue du 1er mai')).toBe('rue du premier mai')
    expect(other('ES', 'calle 2 mayo madrid')).toBe('calle dos mayo madrid')
    expect(other('ES', 'calle dos de mayo madrid')).toBe('calle 2 de mayo madrid')
    expect(other('ES', 'calle 1o de mayo madrid')).toBe('calle primero de mayo madrid')
    expect(other('PT', 'ave primeiro de maio sintra')).toBe('ave 1 de maio sintra')
    expect(other('PT', 'ave 1 de maio sintra')).toBe('ave primeiro de maio sintra')
    expect(other('PT', 'rua 1o de dezembro lisboa')).toBe('rua primeiro de dezembro lisboa')
    expect(other('PT', 'rua 25 de abril lisboa')).toBe('rua vinte e cinco de abril lisboa')
    expect(other('PT', 'rua vinte e cinco de abril lisboa')).toBe('rua 25 de abril lisboa')
    // Poland writes digits everywhere, and a month alone is no date.
    expect(other('PL', '3 maja katowice')).toBeUndefined()
    expect(other('IT', 'via maggio firenze')).toBeUndefined()
    expect(other('FR', 'rue du champ de mars paris')).toBeUndefined()
  })

  it('recognizes Portuguese and Spanish 1º dates without reading 1º as a house number (#363)', () => {
    expect(first('PT', 'av. 1º de maio 47 sintra')).toEqual(['ave 1o maio sintra', '47'])
    expect(first('PT', 'av. 1.º de maio 47 sintra')).toEqual(['ave 1o maio sintra', '47'])
    expect(first('ES', 'calle 1º de mayo 5 madrid')).toEqual(['calle 1o mayo madrid', '5'])
    expect(buildHypotheses('av. primeiro de maio 47 sintra', { countries: ['PT'] })[1]).toMatchObject({
      reason: 'other-spelling',
      search: { text: 'ave 1 maio sintra', typos: false },
      houseNumber: { number: '47' },
    })
  })
})

describe('a king\'s or a pope\'s number elsewhere', () => {
  it('has another spelling, in either direction', () => {
    expect(other('RS', 'kralja petra i beograd')).toBe('kralja petra prvog beograd')
    expect(other('RS', 'kralja aleksandra prvog')).toBe('kralja aleksandra i')
    expect(other('HR', 'kralja petra kresimira iv split')).toBe('kralja petra kresimira cetvrtog split')
    expect(other('HR', 'pape ivana pavla ii')).toBe('pape ivana pavla drugog')
    expect(other('ES', 'calle felipe ii madrid')).toBe('calle felipe segundo madrid')
    expect(other('ES', 'calle alfonso doce madrid')).toBe('calle alfonso xii madrid')
    expect(other('PT', 'rua dom joao v lisboa')).toBe('rua dom joao quinto lisboa')
    expect(other('PL', 'jana pawla ii krakow')).toBe('jana pawla drugiego krakow')
  })

  it('is known up to John XXIII, also where it takes several words', () => {
    expect(other('ES', 'calle juan veintitres murcia')).toBe('calle juan xxiii murcia')
    expect(other('ES', 'calle leon xiii')).toBe('calle leon trece')
    expect(other('PT', 'rua joao vinte e tres braga')).toBe('rua joao xxiii braga')
    expect(other('PT', 'rua joao xxi')).toBe('rua joao vinte e um')
    expect(other('PL', 'jana dwudziestego trzeciego poznan')).toBe('jana xxiii poznan')
    expect(other('PL', 'jana dwudziestego poznan')).toBe('jana xx poznan')
    expect(other('PL', 'mieszka i gniezno')).toBe('mieszka pierwszego gniezno')
    expect(other('HR', 'pape ivana dvadeset treceg')).toBe('pape ivana xxiii')
  })

  it('has every number once, folded as a query is', () => {
    for (const [country, words] of [['ES', 'calle pio'], ['PT', 'rua pio'], ['PL', 'piusa'], ['HR', 'pape pija']] as const) {
      const names = Array.from({ length: 23 }, (_, n) => other(country, `${words} ${romanOf(n + 1)}`))
      expect(new Set(names).size).toBe(23)
      names.forEach((name, n) => expect([name, other(country, name!)]).toEqual([foldText(name!), `${words} ${romanOf(n + 1)}`]))
    }
  })

  it('takes the Serbian word for "and" for no number', () => {
    expect(other('RS', 'petra i pavla nis')).toBeUndefined()
    expect(other('HR', 'svetog petra i pavla')).toBeUndefined()
  })

  it('is no house number', () => {
    expect(first('RS', 'Краља Петра I 9 Београд')[1]).toBe('9')
    expect(first('ES', 'calle felipe ii 4 madrid')).toEqual(['calle felipe ii madrid', '4'])
  })
})

describe('a king\'s or a pope\'s number in Italy', () => {
  it('has another spelling', () => {
    expect(other('IT', 'corso vittorio emanuele ii milano')).toBe('corso vittorio emanuele secondo milano')
    expect(other('IT', 'corso vittorio emanuele secondo milano')).toBe('corso vittorio emanuele ii milano')
    expect(other('IT', 'via papa giovanni xxiii bologna')).toBe('via papa giovanni ventitreesimo bologna')
    expect(other('IT', 'viale umberto i firenze')).toBe('viale umberto primo firenze')
    expect(other('IT', 'via giovanni verdi')).toBeUndefined()
    expect(other('FR', 'rue louis xiv')).toBeUndefined()
  })

  it('is searched as the second reading', () => {
    expect(buildHypotheses('corso vittorio emanuele ii 20 milano', { countries: ['IT'] })[1]).toMatchObject({ reason: 'other-spelling', search: { text: 'corso vittorio emanuele secondo milano', typos: false }, houseNumber: { number: '20' } })
  })

  it('writes Roman numerals', () => {
    expect([1, 4, 9, 14, 19, 23, 24, 31].map(romanOf)).toEqual(['i', 'iv', 'ix', 'xiv', 'xix', 'xxiii', 'xxiv', 'xxxi'])
  })
})
