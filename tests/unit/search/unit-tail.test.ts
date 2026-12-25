import { describe, expect, it } from 'bun:test'
import { profileFor } from '../../../app/Search/profiles'
import { formatAddress } from '../../../app/Search/CountryProfile'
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

  it('is stairs and a flat in Finland, and a unit number in Norway', () => {
    expect(read('FI', 'Mannerheimintie 5 A 12, Helsinki')).toEqual(['mannerheimin vej helsinki', '5', 'a 12'])
    expect(read('FI', 'Mannerheimintie 5A 12, Helsinki').slice(1)).toEqual(['5a', '12'])
    expect(read('FI', 'Mannerheimintie 5 A 00100 Helsinki').slice(1)).toEqual(['5a', null])
    expect(read('NO', 'Karl Johans gate 5 H0101, Oslo').slice(1)).toEqual(['5', 'h0101'])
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
    expect(line('DK', 'Nørrebrogade', 'tv')).toBe('Nørrebrogade 50, tv')
    expect(line('EE', 'Lai tänav', '21')).toBe('Lai tänav 50-21')
    expect(line('EE', 'Lai tänav', 'Kontor')).toBe('Lai tänav 50 Kontor')
    for (const unit of ['1 tv', '2 12', 'st a19', 'kl mf'])
      expect(read('DK', `${line('DK', 'Nørrebrogade', unit)}, 2200 København`)[2]).toBe(unit)
  })
})
