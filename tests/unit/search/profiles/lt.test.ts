import { profileTable } from './table'

profileTable('LT', {
  streets: [
    ['Gedimino prospektas', 'gedimino pr'],
    ['Gedimino pr.', 'gedimino pr'],
    ['Pilies gatvė', 'pilies g'],
    ['Pilies g.', 'pilies g'],
    ['Laisvės alėja', 'laisves allee'],
    ['Katedros aikštė', 'katedros pl'],
    ['Vokiečių g.', 'vokieciu g'],
    ['Konstitucijos pr.', 'konstitucijos pr'],
    ['Didžioji g.', 'didzioji g'],
    ['Šv. Ignoto g.', 'sv ignoto g'],
    ['Ukmergės g.', 'ukmerges g'],
    ['Savanorių pr.', 'savanoriu pr'],
  ],
  queries: [
    ['pilies gatve', 'pilies g'],
  ],
  postcodes: [
    ['LT-01103', 'LT-01103'],
    ['01103', 'LT-01103'],
    ['44280', 'LT-44280'],
    ['LT-92228', 'LT-92228'],
    ['lt 01103', 'LT-01103'],
  ],
  notPostcodes: [
    '0110',
    '011030',
  ],
  partialPostcodes: [
    '011',
  ],
  formats: [
    [{ number: '1', street: 'Gedimino pr.', city: 'Vilnius', postcode: '01103' }, 'Gedimino pr. 1, LT-01103 Vilnius'],
  ],
})
