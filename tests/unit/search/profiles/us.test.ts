import { profileTable } from './table'

profileTable('US', {
  streets: [
    ['Pennsylvania Avenue NW', 'pennsylvania ave nw'],
    ['Pennsylvania Avenue Northwest', 'pennsylvania ave nw'],
    ['Martin Luther King Jr Boulevard', 'martin luther king jr blvd'],
    ['Ocean Drive', 'ocean dr'],
    ['Broadway', 'broadway'],
    ['West 34th Street', 'w 34th st'],
    ['Lake Shore Drive', 'lake shore dr'],
    ['Sunset Boulevard', 'sunset blvd'],
    ['Mount Vernon Place', 'mt vernon pl'],
    ['Saint Charles Avenue', 'st charles ave'],
    ['Old Highway 61', 'old hwy 61'],
    ['Peachtree Court', 'peachtree ct'],
    ['Elm Circle', 'elm cir'],
    ['Garden State Parkway', 'garden state pkwy'],
    ['Main St.', 'main st'],
    ['Avenue of the Americas', 'ave of the americas'],
  ],
  queries: [
    ['pennsylvania ave nw', 'pennsylvania ave nw'],
    ['St. Charles Ave', 'st charles ave'],
    ['w 34th st', 'w 34th st'],
  ],
  postcodes: [
    ['20500', '20500'],
    ['20500-0003', '20500-0003'],
    ['10001', '10001'],
    ['99501', '99501'],
    ['00501', '00501'],
  ],
  notPostcodes: [
    '2050',
    '205000',
    'ABCDE',
  ],
  partialPostcodes: [
    '205',
    '2050',
  ],
  formats: [
    [{ number: '1600', street: 'Pennsylvania Avenue NW', city: 'Washington', state: 'DC', postcode: '20500' }, '1600 Pennsylvania Avenue NW, Washington, DC 20500'],
    [{ number: '350', street: '5th Avenue', unit: 'Suite 3300', city: 'New York', state: 'NY', postcode: '10118' }, '350 5th Avenue Suite 3300, New York, NY 10118'],
    [{ street: 'Pennsylvania Avenue NW', city: 'Washington', state: 'DC' }, 'Pennsylvania Avenue NW, Washington, DC'],
  ],
})
