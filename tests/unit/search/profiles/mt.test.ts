import { profileTable } from './table'

profileTable('MT', {
  streets: [
    ['Triq ir-Repubblika', 'triq ir repubblika'],
    ['Triq il-Kbira', 'triq il kbira'],
    ['Pjazza San Ġorġ', 'pl san gorg'],
    ['Vjal il-Ħelsien', 'vjal il helsien'],
    ['Sqaq Nru 1', 'sqaq nru 1'],
    ['Republic Street', 'republic st'],
    ['Tower Road', 'tower rd'],
    ['St. Anne Street', 'st anne st'],
  ],
  queries: [
    ['republic street', 'republic st'],
    ['pjazza san gorg', 'pl san gorg'],
  ],
  postcodes: [
    ['VLT 1117', 'VLT 1117'],
    ['vlt1117', 'VLT 1117'],
    ['SLM 1601', 'SLM 1601'],
    ['ZTN 1230', 'ZTN 1230'],
  ],
  notPostcodes: [
    'VLT',
    '1117',
    'VL 1117',
    'VLT 111',
  ],
  partialPostcodes: [
    'VLT 11',
  ],
  formats: [
    [{ number: '12', street: 'Triq ir-Repubblika', city: 'Valletta', postcode: 'VLT 1117' }, '12 Triq ir-Repubblika, Valletta VLT 1117'],
  ],
})
