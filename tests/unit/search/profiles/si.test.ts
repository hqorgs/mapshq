import { profileTable } from './table'

profileTable('SI', {
  streets: [
    ['Čopova ulica', 'copova ul'],
    ['Slovenska cesta', 'slovenska cesta'],
    ['Slovenska c.', 'slovenska cesta'],
    ['Prešernov trg', 'presernov trg'],
    ['Trubarjeva cesta', 'trubarjeva cesta'],
    ['Dunajska cesta', 'dunajska cesta'],
    ['Mestni trg', 'mestni trg'],
    ['Wolfova ulica', 'wolfova ul'],
    ['Gosposka ulica', 'gosposka ul'],
    ['Kongresni trg', 'kongresni trg'],
    ['Tržaška cesta', 'trzaska cesta'],
    ['Celovška cesta', 'celovska cesta'],
    ['Ul. Vita Kraigherja', 'ul vita kraigherja'],
  ],
  queries: [
    ['copova ul', 'copova ul'],
  ],
  postcodes: [
    ['1000', '1000'],
    ['2000', '2000'],
    ['6000', '6000'],
    ['4000', '4000'],
    ['SI-1000', '1000'],
  ],
  notPostcodes: [
    '0100',
    '10000',
  ],
  partialPostcodes: [
    '10',
  ],
  formats: [
    [{ number: '1', street: 'Čopova ulica', city: 'Ljubljana', postcode: '1000' }, 'Čopova ulica 1, 1000 Ljubljana'],
  ],
})
