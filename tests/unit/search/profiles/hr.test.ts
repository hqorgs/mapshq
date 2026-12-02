import { profileTable } from './table'

profileTable('HR', {
  streets: [
    ['Ilica', 'ilica'],
    ['Trg bana Jelačića', 'trg bana jelacica'],
    ['Ulica Đure Đakovića', 'ul dure dakovica'],
    ['Vukovarska avenija', 'vukovarska ave'],
    ['Savska cesta', 'savska cesta'],
    ['Frankopanska ulica', 'frankopanska ul'],
    ['Stradun', 'stradun'],
    ['Riva', 'riva'],
    ['Trg Republike Hrvatske', 'trg republike hrvatske'],
    ['Zagrebačka cesta', 'zagrebacka cesta'],
    ['Ul. kralja Zvonimira', 'ul kralja zvonimira'],
    ['Draškovićeva ulica', 'draskoviceva ul'],
    ['Obala Hrvatskog narodnog preporoda', 'obala hrvatskog narodnog preporoda'],
  ],
  queries: [
    ['frankopanska ul', 'frankopanska ul'],
  ],
  postcodes: [
    ['10000', '10000'],
    ['21000', '21000'],
    ['51000', '51000'],
    ['31000', '31000'],
    ['HR-10000', '10000'],
  ],
  notPostcodes: [
    '60000',
    '1000',
  ],
  partialPostcodes: [
    '100',
  ],
  formats: [
    [{ number: '1', street: 'Ilica', city: 'Zagreb', postcode: '10000' }, 'Ilica 1, 10000 Zagreb'],
  ],
})
