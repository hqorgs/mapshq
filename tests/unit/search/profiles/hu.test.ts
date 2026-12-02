import { profileTable } from './table'

profileTable('HU', {
  streets: [
    ['Andrássy út', 'andrassy ut'],
    ['Váci utca', 'vaci u'],
    ['Váci u.', 'vaci u'],
    ['Hősök tere', 'hosok tere'],
    ['Deák Ferenc tér', 'deak ferenc pl'],
    ['Nagykörút', 'nagykorut'],
    ['Teréz körút', 'terez krt'],
    ['Teréz krt.', 'terez krt'],
    ['Rákóczi út', 'rakoczi ut'],
    ['Széchenyi rakpart', 'szechenyi rkp'],
    ['Kossuth Lajos utca', 'kossuth lajos u'],
    ['Bajcsy-Zsilinszky út', 'bajcsy zsilinszky ut'],
    ['Szabadság tér', 'szabadsag pl'],
  ],
  queries: [
    ['vaci utca', 'vaci u'],
  ],
  postcodes: [
    ['1061', '1061'],
    ['1052', '1052'],
    ['4024', '4024'],
    ['6720', '6720'],
    ['H-1061', '1061'],
  ],
  notPostcodes: [
    '0106',
    '10610',
  ],
  partialPostcodes: [
    '10',
  ],
  formats: [
    [{ number: '60', street: 'Andrássy út', city: 'Budapest', postcode: '1062' }, 'Budapest, Andrássy út 60, 1062'],
  ],
})
