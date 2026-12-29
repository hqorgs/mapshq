import type { DocumentRow } from '../../../app/Data/Clustering'
import { describe, expect, it } from 'bun:test'
import { toDocument } from '../../../app/Data/Clustering'
import { streetSpellings } from '../../../app/Search/streetSpellings'

describe('the other spellings a street is indexed under (#410)', () => {
  it.each([
    ['MX', 'calle 14 poniente', ['calle 14 pte']],
    ['MX', 'calle 14 pte', ['calle 14 poniente']],
    ['MX', 'ave 3a norte oriente', ['ave 3a nte ote', 'ave tercera norte oriente', 'ave 3ra norte oriente', 'ave tercera nte ote', 'ave 3ra nte ote']],
    ['MX', 'calle primera', ['calle 1ra', 'calle 1a']],
    ['MX', 'calle oriente', []],
    ['MX', 'calle hidalgo', []],
    ['MX', 'calle quinta', []],
    ['SK', 'nam slovenskeho narodneho povstania', ['nam snp']],
    ['SK', 'nam snp', ['nam slovenskeho narodneho povstania']],
    ['PL', 'tysiaclecia', ['1000 lecia']],
    ['PL', 'mokra', []],
    ['ES', 'calle 14 poniente', []],
    ['PH', 'edsa', ['epifanio de los santos ave']],
    ['PH', 'epifanio de los santos ave', ['edsa']],
    ['PH', 'jp laurel ave', ['j p laurel ave']],
    ['PH', 'j p laurel ave', ['jp laurel ave']],
    ['PH', 't m kalaw st', ['tm kalaw st']],
    ['PH', 'ayala ave', []],
    ['IT', 'viale monte grappa', ['viale montegrappa']],
    ['IT', 'viale montegrappa', ['viale monte grappa']],
    ['IT', 'via monte napoleone', ['via montenapoleone']],
    ['IT', 'via monte di pieta', []],
    ['IT', 'via montecchio', []],
    ['IT', 'via del monte', []],
    ['ES', 'calle monte alto', []],
  ])('%s: %s', (country, name, others) => {
    expect(streetSpellings(name, country)).toEqual(others)
  })

  it('goes into the street of a release, which keeps the name it has', () => {
    const row = {
      id: '7', country: 'MX', region: 'Puebla', locality: 'Puebla', street: 'CALLE 14 PONIENTE', district: null, postcode: '72130', regions: ['Puebla'], localities: ['Puebla'], postcodes: ['72130'], capitals: true,
      lat: 19.05, lon: -98.2, min_lat: 19.05, min_lon: -98.2, max_lat: 19.05, max_lon: -98.2, n_addr: 5n, locality_addresses: 900n, source: 'overture-addresses',
    } as unknown as DocumentRow
    const document = toDocument(row)
    expect(document).toMatchObject({ name: 'calle 14 poniente', d_street: 'Calle 14 Poniente' })
    expect(document.name_alt).toContain('calle 14 pte')
  })
})
