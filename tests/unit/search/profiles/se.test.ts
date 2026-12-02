import { profileTable } from './table'

profileTable('SE', {
  streets: [
    ['Drottninggatan', 'drottning gata'],
    ['Kungsgatan', 'kungs gata'],
    ['Götgatan', 'got gata'],
    ['Sveavägen', 'svea vej'],
    ['Stortorget', 'stor torg'],
    ['Strandvägen', 'strand vej'],
    ['Avenyn', 'avenyn'],
    ['Hamngatan', 'hamn gata'],
    ['Biblioteksgatan', 'biblioteks gata'],
    ['Västerlånggatan', 'vasterlang gata'],
    ['Birger Jarlsgatan', 'birger jarls gata'],
    ['Valhallavägen', 'valhalla vej'],
    ['Lilla Torg', 'lilla torg'],
  ],
  queries: [
    ['drottninggatan', 'drottning gata'],
    ['sveavagen', 'svea vej'],
  ],
  postcodes: [
    ['111 52', '111 52'],
    ['11152', '111 52'],
    ['411 01', '411 01'],
    ['211 20', '211 20'],
    ['753 20', '753 20'],
  ],
  notPostcodes: [
    '011 52',
    '1115',
  ],
  partialPostcodes: [
    '111',
  ],
  formats: [
    [{ number: '1', street: 'Drottninggatan', city: 'Stockholm', postcode: '11151' }, 'Drottninggatan 1, 111 51 Stockholm'],
  ],
})
