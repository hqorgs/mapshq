import { profileTable } from './table'

profileTable('AT', {
  streets: [
    ['Mariahilfer Straße', 'mariahilfer str'],
    ['Kärntner Straße', 'karntner str'],
    ['Getreidegasse', 'getreide gasse'],
    ['Graben', 'graben'],
    ['Stephansplatz', 'stephans pl'],
    ['Ringstraße', 'ring str'],
    ['Herrengasse', 'herren gasse'],
    ['Linzer Gasse', 'linzer gasse'],
    ['Landstraßer Hauptstraße', 'landstrasser haupt str'],
    ['Praterstraße', 'prater str'],
    ['Universitätsring', 'universitatsring'],
    ['Wiedner Gürtel', 'wiedner gurtel'],
    ['Sankt Veiter Gasse', 'st veiter gasse'],
    ['Am Hof', 'am hof'],
  ],
  queries: [
    ['mariahilfer strasse', 'mariahilfer str'],
    ['mariahilferstr', 'mariahilfer str'],
    ['getreide gasse', 'getreide gasse'],
  ],
  postcodes: [
    ['1010', '1010'],
    ['1070', '1070'],
    ['5020', '5020'],
    ['8010', '8010'],
    ['A-1010', '1010'],
  ],
  notPostcodes: [
    '0100',
    '10100',
  ],
  partialPostcodes: [
    '10',
  ],
  formats: [
    [{ number: '1', street: 'Mariahilfer Straße', city: 'Wien', postcode: '1060' }, 'Mariahilfer Straße 1, 1060 Wien'],
    [{ number: '1', street: 'Mariahilfer Straße', unit: 'Top 5', city: 'Wien', postcode: '1060' }, 'Mariahilfer Straße 1 Top 5, 1060 Wien'],
  ],
})
