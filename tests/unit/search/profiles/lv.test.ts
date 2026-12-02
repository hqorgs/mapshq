import { profileTable } from './table'

profileTable('LV', {
  streets: [
    ['Brīvības iela', 'brivibas iela'],
    ['Krišjāņa Barona iela', 'krisjana barona iela'],
    ['Raiņa bulvāris', 'raina blvd'],
    ['Aspazijas bulv.', 'aspazijas blvd'],
    ['Doma laukums', 'doma pl'],
    ['Vienības prospekts', 'vienibas pr'],
    ['Elizabetes iela', 'elizabetes iela'],
    ['Kaļķu iela', 'kalku iela'],
    ['Rātslaukums', 'ratslaukums'],
    ['Tērbatas iela', 'terbatas iela'],
    ['Dzirnavu iela', 'dzirnavu iela'],
    ['Ausekļa iela', 'ausekla iela'],
  ],
  queries: [
    ['raina bulvaris', 'raina blvd'],
  ],
  postcodes: [
    ['LV-1050', 'LV-1050'],
    ['1050', 'LV-1050'],
    ['LV-1010', 'LV-1010'],
    ['LV-3001', 'LV-3001'],
  ],
  notPostcodes: [
    '0105',
    'LV-10500',
  ],
  partialPostcodes: [
    'LV-10',
  ],
  formats: [
    [{ number: '1', street: 'Brīvības iela', city: 'Rīga', postcode: '1050' }, 'Brīvības iela 1, Rīga, LV-1050'],
  ],
})
