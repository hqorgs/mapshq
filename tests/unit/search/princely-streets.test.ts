import { describe, expect, it } from 'bun:test'
import { toDocument } from '../../../app/Data/Clustering'
import { princelyForms } from '../../../app/Search/princelyStreets'
import { profileFor } from '../../../app/Search/profiles'

const rs = profileFor('RS')!

describe('Serbian streets after a prince (#243)', () => {
  it('knows the spoken form of the register\'s name', () => {
    expect(princelyForms('kneza mihaila', rs)).toEqual(['knez mihailova'])
    expect(princelyForms('knjaza milosa', rs)).toEqual(['knjaz miloseva', 'knjaz milosova'])
    expect(princelyForms('kneza stanoja', rs)).toEqual(['knez stanojeva'])
    expect(princelyForms('kneza milete', rs)).toEqual(['knez miletina'])
  })

  it('knows the register\'s form where a town writes the spoken one', () => {
    expect(princelyForms('knez mihajlova', rs)).toEqual(['kneza mihajla'])
    expect(princelyForms('knez miloseva', rs)).toEqual(['kneza milosa'])
    expect(princelyForms('knez miletina', rs)).toEqual(['kneza milete'])
  })

  it('leaves every other name, and other countries, alone', () => {
    for (const name of ['kneza milosa obrenovica', 'knez milosev venac', 'knez selo', 'kralja petra', 'cara dusana', 'knjaza mihajlova'])
      expect(princelyForms(name, rs)).toEqual([])
    expect(princelyForms('kneza mihaila', profileFor('HR')!)).toEqual([])
  })

  it('indexes the street under both, and shows the register\'s', () => {
    const doc = toDocument({
      id: '44', country: 'RS', street: 'KNEZA MIHAILA', locality: 'STARI GRAD', region: null, postcode: null,
      localities: ['STARI GRAD'], postal_cities: null, districts: null, regions: null, postcodes: null,
      n_addr: 73, lat: 44.817, lon: 20.457, min_lon: 20.45, min_lat: 44.814, max_lon: 20.46, max_lat: 44.821, locality_addresses: 4058, source: 'overture-rs',
    })
    expect(doc.name).toBe('kneza mihaila')
    expect(doc.name_alt).toContain('knez mihailova')
    expect(doc.d_street).toBe('Kneza Mihaila')
  })
})
