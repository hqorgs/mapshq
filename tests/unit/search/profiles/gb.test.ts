import { profileTable } from './table'

profileTable('GB', {
  streets: [
    ['Downing Street', 'downing st'],
    ['Baker Street', 'baker st'],
    ['Abbey Road', 'abbey rd'],
    ['Oxford Street', 'oxford st'],
    ['The Mall', 'the mall'],
    ['Royal Crescent', 'royal cres'],
    ['Princes Street', 'princes st'],
    ['Park Lane', 'park ln'],
    ['Sloane Square', 'sloane sq'],
    ['Victoria Embankment', 'victoria embankment'],
    ['St. Mary\'s Road', 'st mary s rd'],
    ['Gloucester Terrace', 'gloucester ter'],
    ['Belgrave Place', 'belgrave pl'],
    ['Albert Close', 'albert cl'],
    ['Kensington Gardens', 'kensington gdns'],
  ],
  queries: [
    ['downing st', 'downing st'],
    ['baker st.', 'baker st'],
  ],
  postcodes: [
    ['SW1A 2AA', 'SW1A 2AA'],
    ['sw1a2aa', 'SW1A 2AA'],
    ['M1 1AE', 'M1 1AE'],
    ['B33 8TH', 'B33 8TH'],
    ['CR2 6XH', 'CR2 6XH'],
    ['DN55 1PT', 'DN55 1PT'],
    ['EC1A 1BB', 'EC1A 1BB'],
    ['W1A 0AX', 'W1A 0AX'],
  ],
  notPostcodes: [
    'SW1A 2A',
    '12345',
    'SW1A',
  ],
  partialPostcodes: [
    'SW1A',
    'SW1A 2',
    'M1',
  ],
  formats: [
    [{ number: '10', street: 'Downing Street', city: 'London', postcode: 'SW1A 2AA' }, '10 Downing Street, London SW1A 2AA'],
    [{ number: '221B', street: 'Baker Street', unit: 'Flat 3', city: 'London', postcode: 'nw16xe' }, 'Flat 3, 221B Baker Street, London NW1 6XE'],
  ],
})
