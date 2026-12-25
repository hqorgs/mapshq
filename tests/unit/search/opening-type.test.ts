import { describe, expect, it } from 'bun:test'
import { toDocument } from '../../../app/Data/Clustering'
import { withoutOpeningType } from '../../../app/Search/CountryProfile'
import { profileFor } from '../../../app/Search/profiles'
import { verifyKeysOf } from '../../../app/Search/tier2/verifyKey'

const document = (street: string, country = 'PL') => toDocument({
  id: '44', country, street, locality: 'Warszawa', region: null, postcode: null,
  localities: ['Warszawa'], postal_cities: null, districts: null, regions: null, postcodes: null,
  n_addr: 70, lat: 52.229, lon: 21.014, min_lon: 21, min_lat: 52.21, max_lon: 21.02, max_lat: 52.24, locality_addresses: 9000, source: 'overture-pl',
})

describe('streets registered with the word for a street in front (#287)', () => {
  it('are named without it, as other cities register theirs', () => {
    for (const written of ['ulica Marszałkowska', 'ul. Marszałkowska', 'Marszałkowska'])
      expect(document(written).name).toBe('marszalkowska')
    expect(document('Ulica grada Vukovara', 'HR').name).toBe('grada vukovara')
  })

  it('are still found, and shown, as registered', () => {
    const doc = document('ulica Marszałkowska')
    expect(doc.name_alt).toEqual(['ul marszalkowska', 'ulica marszalkowska'])
    expect(doc.d_street).toBe('ulica Marszałkowska')
    expect(doc.id).toBe('44')
  })

  it('leaves other types, a street called only Ulica, and other countries alone', () => {
    expect(document('aleja Róż').name).toBe('allee roz')
    expect(document('Ulica').name).toBe('ul')
    expect(withoutOpeningType('rue de rivoli', profileFor('FR')!)).toBeUndefined()
  })

  it('are verified with and without it', () => {
    expect(verifyKeysOf('PL', '00-545', 'ulica Marszałkowska').map(key => key.name)).toEqual(['ul marszalkowska', 'marszalkowska'])
    expect(verifyKeysOf('PL', '00-545', 'Marszałkowska').map(key => key.name)).toEqual(['marszalkowska'])
  })
})
