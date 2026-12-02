import { profileTable } from './table'

profileTable('LU', {
  streets: [
    ['Rue de la Gare', 'rue de la gare'],
    ['Avenue de la Liberté', 'ave de la liberte'],
    ['Boulevard Royal', 'blvd royal'],
    ['Grand-Rue', 'grand rue'],
    ['Place d\'Armes', 'pl d armes'],
    ['Route d\'Arlon', 'rte d arlon'],
    ['Rue du Fort Wallis', 'rue du fort wallis'],
    ['Montée de la Pétrusse', 'montee de la petrusse'],
    ['Boulevard de la Pétrusse', 'blvd de la petrusse'],
    ['Hauptstrooss', 'haupt str'],
    ['Avenue John F. Kennedy', 'ave john f kennedy'],
    ['Côte d\'Eich', 'cote d eich'],
    ['Rue Sainte-Zithe', 'rue ste zithe'],
  ],
  queries: [
    ['av de la liberte', 'ave de la liberte'],
  ],
  postcodes: [
    ['L-1009', 'L-1009'],
    ['1009', 'L-1009'],
    ['L-2449', 'L-2449'],
    ['4002', 'L-4002'],
    ['L-1855', 'L-1855'],
  ],
  notPostcodes: [
    '0123',
    '12345',
  ],
  partialPostcodes: [
    '10',
  ],
  formats: [
    [{ number: '1', street: 'Rue de la Gare', city: 'Luxembourg', postcode: '1009' }, '1 Rue de la Gare, L-1009 Luxembourg'],
  ],
})
