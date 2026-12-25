import { profileTable } from './table'

profileTable('BE', {
  streets: [
    ['Rue de la Loi', 'rue de la loi'],
    ['Wetstraat', 'wet str'],
    ['Avenue Louise', 'ave louise'],
    ['Louizalaan', 'louiza laan'],
    ['Boulevard Anspach', 'blvd anspach'],
    ['Grand-Place', 'grand pl'],
    ['Grote Markt', 'grote markt'],
    ['Chaussée de Waterloo', 'chee de waterloo'],
    ['Waterloosesteenweg', 'waterloose stwg'],
    ['Rue Neuve', 'rue neuve'],
    ['Nieuwstraat', 'nieuw str'],
    ['Meir', 'meir'],
    ['Sint-Pietersnieuwstraat', 'st pietersnieuw str'],
    ['Place Saint-Lambert', 'pl st lambert'],
    ['Veldstraat', 'veld str'],
  ],
  queries: [
    ['wetstr', 'wet str'],
    ['av louise', 'ave louise'],
    ['bd anspach', 'blvd anspach'],
  ],
  postcodes: [
    ['1000', '1000'],
    ['1040', '1040'],
    ['2000', '2000'],
    ['9000', '9000'],
    ['4000', '4000'],
  ],
  notPostcodes: [
    '0999',
    '10000',
  ],
  partialPostcodes: [
    '10',
  ],
  formats: [
    [{ number: '16', street: 'Rue de la Loi', city: 'Bruxelles', postcode: '1000' }, 'Rue de la Loi 16, 1000 Bruxelles'],
    [{ number: '3', street: 'Veldstraat', unit: 'bus 2', city: 'Gent', postcode: '9000' }, 'Veldstraat 3 bus 2, 9000 Gent'],
    [{ number: '3', street: 'Veldstraat', unit: '2', city: 'Gent', postcode: '9000' }, 'Veldstraat 3 bus 2, 9000 Gent'],
    [{ number: '16', street: 'Rue de la Loi', unit: 'b003', city: 'Bruxelles', postcode: '1000' }, 'Rue de la Loi 16 bte b003, 1000 Bruxelles'],
  ],
})
