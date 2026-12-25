import { profileTable } from './table'

profileTable('NL', {
  streets: [
    ['Kalverstraat', 'kalver str'],
    ['Damrak', 'damrak'],
    ['Prinsengracht', 'prinsengracht'],
    ['Coolsingel', 'coolsingel'],
    ['Lange Voorhout', 'lange voorhout'],
    ['Museumplein', 'museum pl'],
    ['Vondelstraat', 'vondel str'],
    ['Stationsweg', 'stations weg'],
    ['Laan van Meerdervoort', 'laan van meerdervoort'],
    ['Javastraat', 'java str'],
    ['Sint Jansstraat', 'st jans str'],
    ['Leidseplein', 'leidse pl'],
    ['Utrechtsestraat', 'utrechtse str'],
    ['Wilhelminalaan', 'wilhelmina laan'],
  ],
  queries: [
    ['prinsengr.', 'prinsengracht'],
    ['kalverstr.', 'kalver str'],
    ['kalver straat', 'kalver str'],
  ],
  postcodes: [
    ['1012 AB', '1012 AB'],
    ['1012ab', '1012 AB'],
    ['3011 AD', '3011 AD'],
    ['2511 BT', '2511 BT'],
    ['9711 LM', '9711 LM'],
  ],
  notPostcodes: [
    '1012 SA',
    '0123 AB',
    '1012',
  ],
  partialPostcodes: [
    '1012',
    '1012 a',
  ],
  formats: [
    [{ number: '1', street: 'Kalverstraat', city: 'Amsterdam', postcode: '1012nx' }, 'Kalverstraat 1, 1012 NX Amsterdam'],
    // An addition is written into the number, as the national register does (#277).
    [{ number: '2', street: 'Plein', unit: 'A', city: 'Den Haag', postcode: '2511cr' }, 'Plein 2A, 2511 CR Den Haag'],
    [{ number: '5', street: 'Herengracht', unit: '1', city: 'Amsterdam', postcode: '1015ba' }, 'Herengracht 5-1, 1015 BA Amsterdam'],
    [{ number: '101', street: 'Biltstraat', unit: 'B-A', city: 'Utrecht', postcode: '3572al' }, 'Biltstraat 101B-A, 3572 AL Utrecht'],
    [{ number: '113', street: 'Biltstraat', unit: 'BS', city: 'Utrecht', postcode: '3572an' }, 'Biltstraat 113-BS, 3572 AN Utrecht'],
    [{ number: '2', street: 'Plein', unit: 'app 26', city: 'Den Haag', postcode: '2511cr' }, 'Plein 2 app 26, 2511 CR Den Haag'],
  ],
})
