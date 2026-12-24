import { profileTable } from './table'

profileTable('BG', {
  streets: [
    ['ул. Граф Игнатиев', 'ul graf ignatiev'],
    ['улица Шипка', 'ul sipka'],
    ['бул. Витоша', 'blvd vitosa'],
    ['булевард Княз Борис I', 'blvd knjaz boris i'],
    ['пл. Славейков', 'pl slaveikov'],
    ['площад Свети Крал', 'pl sveti kral'],
    ['Ulitsa Pirotska', 'ul pirotska'],
    ['ploshtad Tsentralen', 'pl tsentralen'],
    ['Цариградско шосе', 'carigradsko sose'],
    ['ul. Ivan Vazov', 'ul ivan vazov'],
  ],
  queries: [
    ['ulitsa pirotska', 'ul pirotska'],
    ['bulevard vitosha', 'blvd vitosha'],
  ],
  postcodes: [
    ['1000', '1000'],
    ['4000', '4000'],
    ['BG 9000', '9000'],
  ],
  notPostcodes: [
    '0999',
    '100',
    '10000',
  ],
  partialPostcodes: [
    '40',
  ],
  formats: [
    [{ number: '2', street: 'ул. Граф Игнатиев', city: 'София', postcode: '1000' }, 'ул. Граф Игнатиев 2, 1000 София'],
  ],
})
