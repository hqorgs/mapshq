import type { DocumentRow } from '../../app/Data/Clustering'
import { describe, expect, it } from 'bun:test'
import { readBrackets } from '../../app/Data/BracketedParts'
import { toDocument } from '../../app/Data/Clustering'
import { profileFor } from '../../app/Search/profiles'

const read = (street: string, country: string, town: string) => readBrackets(street, country, town, profileFor(country))
const row = (country: string, street: string, locality: string): DocumentRow => ({
  id: '7', country, region: 'ST', locality, street, district: null, postcode: '06749', regions: ['ST'], localities: [locality], postcodes: ['06749'], capitals: false,
  lat: 51.6, lon: 12.3, min_lat: 51.6, min_lon: 12.3, max_lat: 51.6, max_lon: 12.3, n_addr: 5n, locality_addresses: 900n, source: 'overture-addresses',
} as unknown as DocumentRow)

describe('a part of town in brackets (#378)', () => {
  it('shows it only where it says more than the town, and knows the name alone', () => {
    expect(read('Saarstraße (Bitterfeld)', 'DE', 'Bitterfeld-Wolfen')).toEqual({ shown: 'Saarstraße', plain: 'Saarstraße', part: 'Bitterfeld' })
    expect(read('Kirchstraße (Halberstadt)', 'DE', 'Halberstadt').shown).toBe('Kirchstraße')
    expect(read('Gartenweg (Zerbst)', 'DE', 'Zerbst/Anhalt').shown).toBe('Gartenweg')
    expect(read('Gartenweg (Lindau)', 'DE', 'Zerbst/Anhalt')).toEqual({ shown: 'Gartenweg (Lindau)', plain: 'Gartenweg', part: 'Lindau' })
    expect(read('CAMINO DE LA CUESTA (SANTURIO)', 'ES', 'Gijón')).toEqual({ shown: 'CAMINO DE LA CUESTA (SANTURIO)', plain: 'CAMINO DE LA CUESTA', part: 'SANTURIO' })
    // Two letters are a register's own code.
    expect(read('Karlstraße (WZ)', 'DE', 'Wetzlar')).toEqual({ shown: 'Karlstraße (WZ)', plain: 'Karlstraße', part: undefined })
  })

  it('leaves what is no part of a name, another street or another name', () => {
    expect(read('Θήρας (πάροδος)', 'GR', 'Πειραιάς')).toEqual({ shown: 'Θήρας (πάροδος)' })
    expect(read('Ruutitehtaantie (Rak 56)', 'FI', 'Vihtavuori')).toEqual({ shown: 'Ruutitehtaantie (Rak 56)' })
    expect(read('Calle (Guadalupe Victoria)', 'MX', 'Tula de Allende')).toEqual({ shown: 'Calle (Guadalupe Victoria)' })
    expect(read('Calle Carmen Salinas (Calle 28)', 'MX', 'Torreón')).toEqual({ shown: 'Calle Carmen Salinas (Calle 28)', plain: 'Calle Carmen Salinas', part: undefined })
    expect(read('Altini (kod Bolare) - Altini (di Bolara)', 'HR', 'Grožnjan')).toEqual({ shown: 'Altini (kod Bolare) - Altini (di Bolara)' })
    expect(read('Hauptstraße', 'DE', 'Halle (Saale)')).toEqual({ shown: 'Hauptstraße' })
  })

  it('finds the street by its name alone and by the part, under the id it had', () => {
    const own = toDocument(row('DE', 'Saarstraße (Bitterfeld)', 'Bitterfeld-Wolfen'))
    expect(own).toMatchObject({ id: '7', d_street: 'Saarstraße', d_locality: 'Bitterfeld-Wolfen', name: toDocument(row('DE', 'Saarstraße', 'Bitterfeld-Wolfen')).name })
    const other = toDocument(row('DE', 'Gartenweg (Lindau)', 'Zerbst/Anhalt'))
    expect(other.d_street).toBe('Gartenweg (Lindau)')
    expect(other.name_alt).toContain(toDocument(row('DE', 'Gartenweg', 'Zerbst/Anhalt')).name)
    expect(other.locality).toContain('lindau')
  })
})
