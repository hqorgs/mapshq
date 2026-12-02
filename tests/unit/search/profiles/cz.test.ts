import { profileTable } from './table'

profileTable('CZ', {
  streets: [
    ['Václavské náměstí', 'vaclavske nam'],
    ['Národní', 'narodni'],
    ['Na Příkopě', 'na prikope'],
    ['Pařížská', 'parizska'],
    ['Karlova', 'karlova'],
    ['Staroměstské náměstí', 'staromestske nam'],
    ['Třída Kapitána Jaroše', 'tr kapitana jarose'],
    ['Masarykovo nábřeží', 'masarykovo nabr'],
    ['Vinohradská', 'vinohradska'],
    ['Nerudova', 'nerudova'],
    ['Dlouhá', 'dlouha'],
    ['Husova třída', 'husova tr'],
  ],
  queries: [
    ['vaclavske nam.', 'vaclavske nam'],
    ['masarykovo nabr', 'masarykovo nabr'],
  ],
  postcodes: [
    ['110 00', '110 00'],
    ['11000', '110 00'],
    ['602 00', '602 00'],
    ['301 00', '301 00'],
    ['120 00', '120 00'],
  ],
  notPostcodes: [
    '010 00',
    '1100',
  ],
  partialPostcodes: [
    '110',
    '110 0',
  ],
  formats: [
    [{ number: '1', street: 'Václavské náměstí', city: 'Praha', postcode: '11000' }, 'Václavské náměstí 1, 110 00 Praha'],
  ],
})
