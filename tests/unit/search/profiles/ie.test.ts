import { profileTable } from './table'

profileTable('IE', {
  streets: [
    ['O\'Connell Street', 'o connell st'],
    ['Grafton Street', 'grafton st'],
    ['Sráid Uí Chonaill', 'st ui chonaill'],
    ['Dame Street', 'dame st'],
    ['Merrion Square', 'merrion sq'],
    ['Shop Street', 'shop st'],
    ['Patrick Street', 'patrick st'],
    ['Bóthar na Trá', 'rd na tra'],
    ['Northumberland Road', 'northumberland rd'],
    ['Harcourt Terrace', 'harcourt ter'],
    ['Henry Street', 'henry st'],
    ['Leeson Lane', 'leeson ln'],
  ],
  queries: [
    ['grafton st', 'grafton st'],
  ],
  postcodes: [
    ['D02 X285', 'D02 X285'],
    ['d02x285', 'D02 X285'],
    ['A65 F4E2', 'A65 F4E2'],
    ['T12 XN73', 'T12 XN73'],
    ['H91 E2K3', 'H91 E2K3'],
    ['D6W 1234', 'D6W 1234'],
  ],
  notPostcodes: [
    'B02 X285',
    'D02 X28',
    '12345',
  ],
  partialPostcodes: [
    'D02',
    'D02 X',
  ],
  formats: [
    [{ number: '1', street: 'O\'Connell Street', city: 'Dublin', postcode: 'D01 F5P2' }, '1 O\'Connell Street, Dublin, D01 F5P2'],
  ],
})
