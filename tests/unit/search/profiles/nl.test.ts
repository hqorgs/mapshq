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
  ],
})
