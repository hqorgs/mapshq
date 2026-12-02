import { profileTable } from './table'

profileTable('FI', {
  streets: [
    ['Mannerheimintie', 'mannerheimin vej'],
    ['Aleksanterinkatu', 'aleksanterin gata'],
    ['Esplanadi', 'esplanadi'],
    ['Hämeenkatu', 'hameen gata'],
    ['Kauppatori', 'kauppa torg'],
    ['Pohjoisesplanadi', 'pohjoisesplanadi'],
    ['Bulevardi', 'bulevardi'],
    ['Mannerheimvägen', 'mannerheim vej'],
    ['Unioninkatu', 'unionin gata'],
    ['Senaatintori', 'senaatin torg'],
    ['Itäinen Pitkäkatu', 'itainen pitka gata'],
    ['Hakaniemen tori', 'hakaniemen torg'],
    ['Kaivokatu', 'kaivo gata'],
  ],
  queries: [
    ['mannerheimintie', 'mannerheimin vej'],
    ['aleksanterinkatu', 'aleksanterin gata'],
  ],
  postcodes: [
    ['00100', '00100'],
    ['33100', '33100'],
    ['20100', '20100'],
    ['90100', '90100'],
    ['00180', '00180'],
  ],
  notPostcodes: [
    '0010',
    '001000',
  ],
  partialPostcodes: [
    '001',
  ],
  formats: [
    [{ number: '1', street: 'Mannerheimintie', city: 'Helsinki', postcode: '00100' }, 'Mannerheimintie 1, 00100 Helsinki'],
    [{ number: '5', street: 'Hämeenkatu', unit: 'as 12', city: 'Tampere', postcode: '33100' }, 'Hämeenkatu 5 as 12, 33100 Tampere'],
  ],
})
