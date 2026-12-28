import { describe, expect, it } from 'bun:test'
import { profileFor } from '../../../app/Search/profiles'
import { floorAsWritten } from '../../../app/Search/Query/floors'
import { formatAddress, unitAsWritten } from '../../../app/Search/CountryProfile'
import { buildHypotheses } from '../../../app/Search/Query/hypotheses'
import { matchUnit } from '../../../app/Search/tier2/UnitCodec'

/** Flats written the way each country writes them (#281). */

const read = (country: string, q: string) => {
  const h = buildHypotheses(q, { countries: [country] })[0]!
  return [h.search.text, h.houseNumber ? h.houseNumber.number + h.houseNumber.suffix : null, h.unit?.value ?? null]
}

describe('the flat after a house number', () => {
  it('is a floor and a door in Denmark', () => {
    for (const q of ['Nørrebrogade 50, 1. tv, 2200 København', 'Nørrebrogade 50 1 tv 2200 København', 'nørrebrogade 50 1. tv, 2200 københavn'])
      expect(read('DK', q)).toEqual(['norrebro gata 2200 kobenhavn', '50', '1 tv'])
    expect(read('DK', 'Nørrebrogade 50, 1., 2200 København')).toEqual(['norrebro gata 2200 kobenhavn', '50', '1'])
    expect(read('DK', 'Nørrebrogade 50, st., 2200 København')).toEqual(['norrebro gata 2200 kobenhavn', '50', 'st'])
    expect(read('DK', 'Øresundsvej 128, 1. 8, 2300 København')[2]).toBe('1 8')
    expect(read('DK', 'Nygårdsvænget 34, st. a19, 2800 Lyngby')[2]).toBe('st a19')
    expect(read('DK', 'Vestergade 12A, kl. mf, 8000 Aarhus').slice(1)).toEqual(['12a', 'kl mf'])
  })

  it('is not a town or a postcode being typed in Denmark', () => {
    expect(read('DK', 'Vestergade 5, St. Heddinge').slice(1)).toEqual(['5', null])
    expect(read('DK', 'Nørrebrogade 50, 22')[2]).toBeNull()
    expect(read('DK', 'Nørrebrogade 50, 2200 København N')).toEqual(['norrebro gata 2200 kobenhavn n', '50', null])
  })

  it('is a house or an entrance on the plot in German (#440)', () => {
    for (const q of ['Bahnhofstrasse 18 (Haus A), Huttwil', 'Bahnhofstrasse 18 Haus A, Huttwil', 'Bahnhofstrasse 18, Haus A, Huttwil'])
      expect(read('CH', q)).toEqual(['bahnhof str huttwil', '18', 'haus a'])
    expect(read('DE', 'Hauptstraße 5 Aufgang 2 10827 Berlin')).toEqual(['haupt str 10827 berlin', '5', 'aufgang 2'])
    expect(read('AT', 'Hauptstraße 5 (Hinterhaus), Wien')).toEqual(['haupt str wien', '5', 'hinterhaus'])
    // A town, and a word that is still being typed.
    expect(read('AT', 'Dorf 18 Haus im Ennstal')).toEqual(['dorf haus im ennstal', '18', null])
    expect(read('DE', 'Hauptstraße 5, Hinterhaus')[0]).toBe('haupt str hinterhaus')
  })

  it('is a shop in Serbia, behind a semicolon and with a point in it (#440)', () => {
    expect(read('RS', 'Bulevar Mihajla Pupina 4; lok 1.71, Beograd')).toEqual(['blvd mihajla pupina beograd', '4', '1.71'])
    expect(read('HR', 'Ilica 4 lok 2, Zagreb')).toEqual(['ilica zagreb', '4', '2'])
  })

  it('is a number before the word for a flat in Latvia', () => {
    const joined = ['brivibas iela riga', '4-222']
    expect(read('LV', 'Brīvības iela 4-222.kab Rīga').slice(0, 2)).toEqual(joined)
    expect(read('LV', 'Brīvības iela 4-222.kab., Rīga').slice(0, 2)).toEqual(joined)
    expect(read('LV', 'Brīvības iela 4-222 kab. Rīga').slice(0, 2)).toEqual(joined)
    for (const q of ['Brīvības iela 4, 222. kab., Rīga', 'Brīvības iela 4 222. kab. Rīga', 'Brīvības iela 4, 222 kabinets, Rīga'])
      expect(read('LV', q)).toEqual(['brivibas iela riga', '4', '222'])
  })

  it('is stairs and a flat in Finland, and a unit number in Norway', () => {
    expect(read('FI', 'Mannerheimintie 5 A 12, Helsinki')).toEqual(['mannerheimin vej helsinki', '5', 'a 12'])
    expect(read('FI', 'Mannerheimintie 5A 12, Helsinki').slice(1)).toEqual(['5a', '12'])
    expect(read('FI', 'Mannerheimintie 5 A 00100 Helsinki').slice(1)).toEqual(['5a', null])
    expect(read('NO', 'Karl Johans gate 5 H0101, Oslo').slice(1)).toEqual(['5', 'h0101'])
  })

  it('is a floor and a door in Spain, in Castilian and Catalan', () => {
    for (const [q, unit] of [['Calle Mayor 20, 3º B, Madrid', '3o b'], ['Calle Mayor 20 3º B Madrid', '3o b'], ['Calle Mayor 20, 3 izq, Madrid', '3 izq'], ['Calle Mayor 20 3 dcha Madrid', '3 dcha'], ['Calle Mayor 20, bajo, Madrid', 'bajo'], ['Calle Mayor 20 piso 3 puerta 2 Madrid', '3 2']] as const)
      expect(read('ES', q)).toEqual(['calle mayor madrid', '20', unit])
    // As the postal union's sheet writes them.
    expect(read('ES', 'Calle Huertas 18, 4º, C, 29400 Marbella')).toEqual(['calle huertas 29400 marbella', '18', '4o c'])
    expect(read('ES', 'Plaza de las Descalzas 27, Esc 2, 3º, C, 45012 Toledo').slice(1)).toEqual(['27', 'esc 2 3o c'])
    expect(read('ES', 'Avinguda Diagonal 400 2n 1a Barcelona')).toEqual(['ave diagonal barcelona', '400', '2n 1a'])
    // No floor: a letter of the house, a town, a postcode.
    expect(read('ES', 'Calle Mayor 20 B Madrid').slice(1)).toEqual(['20b', null])
    expect(read('ES', 'Calle Mayor 20, 28013 Madrid').slice(1)).toEqual(['20', null])
    expect(read('ES', 'Calle Mayor 20 Alicante').slice(1)).toEqual(['20', null])
  })

  it('is a floor and a side in Portugal (#351)', () => {
    for (const [q, unit] of [
      ['Rua Augusta 36, 1º Dto, Lisboa', '1 dto'], ['Rua Augusta nº 36 1º Dto, Lisboa', '1 dto'], ['Rua Augusta 36, 1.º Dt.º, Lisboa', '1 dto'], ['Rua Augusta 36 - 2º Esq, Lisboa', '2 esq'],
      ['Rua Augusta 36, R/C Dto, Lisboa', 'rc dto'], ['Rua Augusta 36, r/c, Lisboa', 'rc'], ['Rua Augusta 36, 2º Frente, Lisboa', '2 ft'], ['Rua Augusta 36, 3.ºD, Lisboa', '3 d'],
      ['Rua Augusta 36, 3º Esquerdo Frente, Lisboa', '3 esq ft'], ['Rua Augusta 36 3 ESQ FT Lisboa', '3 esq ft'], ['Rua Augusta 36, 2º Centro, Lisboa', '2 centro'], ['Rua Augusta 36, cave esq, Lisboa', 'cv esq'],
      ['Rua Augusta 36, 1º, Lisboa', '1'], ['Rua Augusta 36 1º Lisboa', '1'], ['Rua Augusta 36 2 Esq Lisboa', '2 esq'],
    ] as const)
      expect([q, ...read('PT', q)]).toEqual([q, 'rua augusta lisboa', '36', unit])
    expect(buildHypotheses('Rua Augusta 36, 1.º Dt.º, Lisboa', { countries: ['PT'] })[0]!.unitText).toBe('1º Dtº')
    // A house, block or entrance of a plot, and a building with a run of numbers (#321).
    for (const [q, house, unit] of [
      ['Rua Augusta 12 casa 3, Lisboa', '12', 'casa 3'], ['Rua Augusta 5 Bloco 2, 1º Dto, Lisboa', '5', 'bl 2 1 dto'], ['Rua Augusta 5 BL 02 1 DTO Lisboa', '5', 'bl 2 1 dto'], ['Rua Augusta 9 C09, Lisboa', '9', 'c 9'],
      ['Rua Augusta 98-100, 3º Esq, Lisboa', '98-100', '3 esq'], ['Rua Augusta casa 9, Lisboa', 'casa 9', null], ['Rua Augusta B9, Lisboa', 'b9', null], ['Rua Augusta C8 P5, Lisboa', 'c8 p5', null],
      ['Rua Augusta CCI 103, Lisboa', '103', null],
    ] as const)
      expect([q, ...read('PT', q)]).toEqual([q, 'rua augusta lisboa', house, unit])
    // Names of streets and towns.
    expect(read('PT', 'Rua Augusta 7 Casa Branca')).toEqual(['rua augusta casa branca', '7', null])
    expect(read('PT', 'Rua C8 12, Lisboa')).toEqual(['rua c8 lisboa', '12', null])
    expect(read('PT', 'Rua C8, Lisboa')).toEqual(['rua c8 lisboa', null, null])
    expect(read('PT', 'Rua da Casa 9, Lisboa')).toEqual(['rua casa lisboa', '9', null])
    // A date in a street's name, and a town that is still being typed.
    expect(read('PT', 'Rua 1º de Dezembro 36, Lisboa').slice(1)).toEqual(['36', null])
    expect(read('PT', 'Rua Augusta 36 1º e')).toEqual(['rua augusta e', '36', '1'])
    expect(buildHypotheses('Rua Augusta 36, 1º Dto, Lisboa')[0]!.country).toBe('PT')
  })

  it('is an office in the Baltic countries and Poland (#351)', () => {
    expect(read('LV', 'Brīvības iela 40 kab. 12, Rīga')).toEqual(['brivibas iela riga', '40', '12'])
    expect(read('LT', 'Gedimino pr. 9 kab. 12, Vilnius').slice(1)).toEqual(['9', '12'])
    expect(read('PL', 'ul. Pabianicka 25 gab. 210, Wrocław').slice(1)).toEqual(['25', '210'])
  })

  it('comes after a number with its sign written to it (#351)', () => {
    for (const [country, q] of [['ES', 'Bajada de San Juan nº36, Santander'], ['FR', 'rue de Rivoli n°36, Paris'], ['IT', 'Via Roma n°36 Torino'], ['PT', 'Rua Augusta nº36, Lisboa'], ['BG', 'ул. Витоша №36 София']] as const)
      expect([q, read(country, q)[1]]).toEqual([q, '36'])
  })

  it('is part of the number in Austria, after a slash', () => {
    expect(read('AT', 'Kärntner Straße 10/2/5, 1010 Wien').slice(1)).toEqual(['10/2/5', null])
  })

  it('keeps the words it was typed with', () => {
    const typed = (country: string, q: string) => buildHypotheses(q, { countries: [country] })[0]!.unitText
    expect(typed('ES', 'Calle Mayor 20 3º B Madrid')).toBe('3º B')
    expect(typed('AT', 'Mariahilfer Straße 1 Top 5, 1060 Wien')).toBe('Top 5')
    expect(typed('ES', 'Calle Mayor 20 piso 3 puerta 2 Madrid')).toBe('piso 3 puerta 2')
    expect(typed('US', '350 5th Ave Apt 4B, New York')).toBe('Apt 4B')
  })

  it('is read without a country where no other country writes it so', () => {
    const guess = (q: string) => { const h = buildHypotheses(q)[0]!; return [h.houseNumber?.number, h.unit?.value ?? null] }
    expect(guess('Nørrebrogade 50, 1. tv, 2200 København N')).toEqual(['50', '1 tv'])
    expect(guess('Nørrebrogade 50 st th 2200 København N')).toEqual(['50', 'st th'])
    expect(guess('Calle Mayor 20, 3º B, 28013 Madrid')).toEqual(['20', '3o b'])
    expect(guess('Avinguda Diagonal 400 2n 1a Barcelona')).toEqual(['400', '2n 1a'])
    expect(guess('Karl Johans gate 5 H0101, Oslo')).toEqual(['5', 'h0101'])
    // New York's streets are not Danish doors.
    expect(buildHypotheses('new york 350 5 th ave')[0]!.country).toBe('US')
    expect(buildHypotheses('main st 20 1 st floor')[0]!.country).toBe('US')
  })

  it('has its letter case back when it was typed (a query is lower case)', () => {
    const written = (country: string, unit: string) => unitAsWritten(unit, profileFor(country)!)
    expect([written('AT', 'top 5'), written('US', 'apt 4b'), written('NO', 'h0101'), written('FI', 'a 12')]).toEqual(['Top 5', 'Apt 4B', 'H0101', 'A 12'])
    expect([written('ES', '3º b'), written('ES', '2n 1a'), written('ES', 'piso 3 puerta 2'), written('DK', '1. tv')]).toEqual(['3º B', '2n 1a', 'piso 3 puerta 2', '1. tv'])
  })

  it('tells floor 1 door 11 from floor 11 door 1', () => {
    const units = ['11 1', '1 11'].map(unit => ({ unit, latE6: 0, lngE6: 0 }))
    expect(matchUnit(units, '1 11').exact?.unit).toBe('1 11')
    expect(matchUnit(units, '11 1').exact?.unit).toBe('11 1')
  })

  it('is written the official way, and read back', () => {
    const line = (country: string, street: string, unit: string) => formatAddress({ number: '50', street, unit }, profileFor(country)!)
    expect(line('DK', 'Nørrebrogade', '1 tv')).toBe('Nørrebrogade 50, 1. tv')
    expect(line('DK', 'Nørrebrogade', 'st a19')).toBe('Nørrebrogade 50, st. a19')
    expect(line('DK', 'Nørrebrogade', 'st')).toBe('Nørrebrogade 50, st.')
    expect(line('DK', 'Nørrebrogade', '1. TV')).toBe('Nørrebrogade 50, 1. tv')
    expect(line('DK', 'Nørrebrogade', 'tv')).toBe('Nørrebrogade 50, tv')
    expect(line('IS', 'Laugavegur', 'A')).toBe('Laugavegur 50A')
    expect(line('IS', 'Laugavegur', 'bakhús')).toBe('Laugavegur 50 bakhús')
    expect(line('IT', 'Via Mazzola', 'A')).toBe('Via Mazzola 50/A')
    expect(read('IT', 'Via Mazzola 50/A, 00142 Roma').slice(1)).toEqual(['50a', null])
    expect(line('ES', 'Calle Huertas', '4º C')).toBe('Calle Huertas 50, 4º C')
    expect(line('ES', 'Calle Mayor', 'D')).toBe('Calle Mayor 50 D')
    expect(line('EE', 'Lai tänav', '21')).toBe('Lai tänav 50-21')
    expect(line('EE', 'Lai tänav', 'Kontor')).toBe('Lai tänav 50 Kontor')
    // A floor stands apart from the number (#338).
    expect(line('DE', 'Hauptstraße', floorAsWritten('3. og'))).toBe('Hauptstraße 50, 3. OG')
    expect(line('DE', 'Hauptstraße', floorAsWritten('eg'))).toBe('Hauptstraße 50, EG')
    expect(line('NL', 'Kalverstraat', floorAsWritten('2E Verdieping'))).toBe('Kalverstraat 50, 2e verdieping')
    expect(line('PL', 'ulica Polna', floorAsWritten('2 piętro'))).toBe('ulica Polna 50, 2 piętro')
    expect(floorAsWritten('34TH FLOOR')).toBe('34th Floor')
    for (const unit of ['1 tv', '2 12', 'st a19', 'kl mf'])
      expect(read('DK', `${line('DK', 'Nørrebrogade', unit)}, 2200 København`)[2]).toBe(unit)
  })
})
