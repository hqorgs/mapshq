import { profileTable } from './table'

profileTable('RS', {
  streets: [
    ['Кнез Михаилова', 'knez mihailova'],
    ['Knez Mihailova', 'knez mihailova'],
    ['Булевар краља Александра', 'blvd kralja aleksandra'],
    ['Bulevar kralja Aleksandra', 'blvd kralja aleksandra'],
    ['Улица Кнеза Милоша', 'ul kneza milosa'],
    ['Trg Republike', 'trg republike'],
    ['Теразије', 'terazije'],
    ['Немањина', 'nemanjina'],
    ['Скадарска', 'skadarska'],
    ['Bulevar oslobođenja', 'blvd oslobodenja'],
    ['Zmaj Jovina', 'zmaj jovina'],
    ['Ђорђа Вајферта', 'dorda vajferta'],
    ['Карађорђева', 'karadordeva'],
  ],
  queries: [
    ['bul kralja aleksandra', 'blvd kralja aleksandra'],
  ],
  postcodes: [
    ['11000', '11000'],
    ['21000', '21000'],
    ['18000', '18000'],
    ['34000', '34000'],
    ['RS-11000', '11000'],
  ],
  notPostcodes: [
    '41000',
    '1100',
  ],
  partialPostcodes: [
    '110',
  ],
  formats: [
    [{ number: '1', street: 'Knez Mihailova', city: 'Beograd', postcode: '11000' }, 'Knez Mihailova 1, 11000 Beograd'],
  ],
})
