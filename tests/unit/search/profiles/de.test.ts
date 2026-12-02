import { profileTable } from './table'

profileTable('DE', {
  streets: [
    ['Hauptstraße', 'haupt str'],
    ['Unter den Linden', 'unter den linden'],
    ['Kurfürstendamm', 'kurfurstendamm'],
    ['Königsallee', 'konigs allee'],
    ['Friedrichstraße', 'friedrich str'],
    ['Straße des 17. Juni', 'str des 17 juni'],
    ['Marienplatz', 'marien pl'],
    ['Am Mühlenweg', 'am muhlen weg'],
    ['Schloßstraße', 'schloss str'],
    ['Alexanderplatz', 'alexander pl'],
    ['Zeil', 'zeil'],
    ['Sankt-Georg-Straße', 'st georg str'],
    ['Domstr.', 'dom str'],
    ['Berliner Allee', 'berliner allee'],
  ],
  queries: [
    ['hauptstr', 'haupt str'],
    ['hauptstrasse', 'haupt str'],
    ['haupt str', 'haupt str'],
    ['haupt strasse', 'haupt str'],
    ['friedrichstr.', 'friedrich str'],
  ],
  postcodes: [
    ['10115', '10115'],
    ['80331', '80331'],
    ['01067', '01067'],
    ['D-10115', '10115'],
    ['20095', '20095'],
  ],
  notPostcodes: [
    '1011',
    '101155',
    'ABCDE',
  ],
  partialPostcodes: [
    '101',
  ],
  formats: [
    [{ number: '12', street: 'Hauptstraße', city: 'Berlin', postcode: '10115' }, 'Hauptstraße 12, 10115 Berlin'],
    [{ street: 'Unter den Linden', city: 'Berlin' }, 'Unter den Linden, Berlin'],
  ],
})
