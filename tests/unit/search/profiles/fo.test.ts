import { profileTable } from './table'

profileTable('FO', {
  streets: [
    ['Niels Finsens gøta', 'niels finsens gata'],
    ['Áarvegur', 'aar vej'],
    ['Tinghúsvegur', 'tinghus vej'],
    ['Jónas Broncks gøta', 'jonas broncks gata'],
    ['Dalavegur', 'dala vej'],
    ['Undir Glaðsheyggi', 'undir gladsheyggi'],
    ['R.C. Effersøes gøta', 'r c effersoes gata'],
    ['Havnargøta', 'havnar gata'],
    ['Sverrisgøta', 'sverris gata'],
    ['Hoyvíksvegur', 'hoyviks vej'],
    ['Bryggjubakki', 'bryggjubakki'],
    ['Jekaragøta', 'jekara gata'],
  ],
  queries: [
    ['niels finsens gota', 'niels finsens gata'],
  ],
  postcodes: [
    ['100', 'FO-100'],
    ['110', 'FO-110'],
    ['FO-100', 'FO-100'],
    ['700', 'FO-700'],
    ['510', 'FO-510'],
  ],
  notPostcodes: [
    '1000',
    '010',
  ],
  partialPostcodes: [
    '10',
  ],
  formats: [
    [{ number: '1', street: 'Niels Finsens gøta', city: 'Tórshavn', postcode: '100' }, 'Niels Finsens gøta 1, FO-100 Tórshavn'],
  ],
})
