import { describe, expect, it } from 'bun:test'
import { toDocument } from '../../../app/Data/Clustering'
import { possessiveForms } from '../../../app/Search/possessiveStreets'
import { profileFor } from '../../../app/Search/profiles'

const hr = profileFor('HR')!
const si = profileFor('SI')!
const rs = profileFor('RS')!

describe('streets called after a person (#402)', () => {
  it('knows the short name of a street with the full one', () => {
    expect(possessiveForms('Ulica Ivana Tkalčića', hr)).toEqual(['tkalčićeva ulica'])
    expect(possessiveForms('Ulica Silvija Strahimira Kranjčevića', hr)).toEqual(['kranjčevićeva ulica'])
    expect(possessiveForms('Ulica Velimira Škorpika', hr)).toEqual(['škorpikova ulica'])
    expect(possessiveForms('Josipa Jurja Strossmayera', hr)).toEqual(['strossmayerova ulica'])
    expect(possessiveForms('Ulica Josipa Kozarca', hr)).toEqual(['kozarčeva ulica'])
    expect(possessiveForms('Ulica Vladimira Preloga', hr)).toEqual(['prelogova ulica'])
    expect(possessiveForms('S. Radića', hr)).toEqual(['radićeva ulica'])
    expect(possessiveForms('Trg Eugena Kvaternika', hr)).toEqual(['kvaternikov trg'])
    expect(possessiveForms('Ulica Matije Murka', si)).toEqual(['murkova ulica'])
    expect(possessiveForms('MIHAILA PUPINA', rs)).toEqual(['pupinova'])
    expect(possessiveForms('CARA DUŠANA', rs)).toEqual(['dušanova'])
    expect(possessiveForms('CARA LAZARA', rs)).toEqual(['lazareva'])
    expect(possessiveForms('Ulica kralja Zvonimira', hr)).toEqual(['zvonimirova ulica'])
  })

  it('knows the family name of a street with the short one', () => {
    expect(possessiveForms('Matoševa', hr)).toEqual(['ulica matoša'])
    expect(possessiveForms('Marulićeva ulica', hr)).toEqual(['ulica marulića'])
    expect(possessiveForms('Kajuhova ulica', si)).toEqual(['ulica kajuha'])
    expect(possessiveForms('NUŠIĆEVA', rs)).toEqual(['nušića'])
  })

  it('leaves names that only look like it, and other countries, alone', () => {
    for (const name of ['Nova ulica', 'Nova cesta', 'Ulica brijestova', 'Put Vlahova', 'Medvidovića Draga', 'Ulica braće Radića', 'Čemernica Lonjska', 'Ulica Franje Račkoga', 'Ulica Zrinskih i Frankopana', 'Svetog Jovana Krstitelja', 'Ulica 30. svibnja', 'Riva', 'Gorica', 'Ulica Nenada Popova', 'Obala maršala Tita', ''])
      expect(possessiveForms(name, hr)).toEqual([])
    for (const name of ['Rožna dolina', 'Sinja gorica', 'Dolnja Težka Voda', 'Gledališka stolba'])
      expect(possessiveForms(name, si)).toEqual([])
    expect(possessiveForms('Ulica Ivana Tkalčića', profileFor('CZ')!)).toEqual([])
  })

  const row = { postal_cities: null, districts: null, regions: null, postcodes: null, region: null, postcode: null, n_addr: 70, lat: 45.815, lon: 15.976, min_lon: 15.97, min_lat: 45.81, max_lon: 15.98, max_lat: 45.82, locality_addresses: 120000, source: 'overture-hr' }
  it('indexes the street under both, and shows the register\'s', () => {
    const doc = toDocument({ ...row, id: '45', country: 'HR', street: 'Ulica Ivana Tkalčića', locality: 'Zagreb', localities: ['Zagreb'] })
    expect(doc.name_alt).toContain('tkalciceva ulica')
    expect(doc.d_street).toBe('Ulica Ivana Tkalčića')
    expect(toDocument({ ...row, id: '46', country: 'HR', street: 'Matoševa', locality: 'Split', localities: ['Split'] }).name_alt).toContain('ulica matosa')
  })
})
