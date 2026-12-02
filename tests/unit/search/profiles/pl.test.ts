import { profileTable } from './table'

profileTable('PL', {
  streets: [
    ['ul. Marszałkowska', 'ul marszalkowska'],
    ['Marszałkowska', 'marszalkowska'],
    ['Aleje Jerozolimskie', 'allee jerozolimskie'],
    ['al. Jerozolimskie', 'allee jerozolimskie'],
    ['Plac Defilad', 'pl defilad'],
    ['pl. Zamkowy', 'pl zamkowy'],
    ['Nowy Świat', 'nowy swiat'],
    ['Krakowskie Przedmieście', 'krakowskie przedmiescie'],
    ['ul. Floriańska', 'ul florianska'],
    ['Rynek Główny', 'rynek glowny'],
    ['os. Tysiąclecia', 'os tysiaclecia'],
    ['ul. Piotrkowska', 'ul piotrkowska'],
    ['Długi Targ', 'dlugi targ'],
    ['Aleja Róż', 'allee roz'],
  ],
  queries: [
    ['ulica marszalkowska', 'ul marszalkowska'],
  ],
  postcodes: [
    ['00-950', '00-950'],
    ['00950', '00-950'],
    ['31-001', '31-001'],
    ['80-831', '80-831'],
    ['90-001', '90-001'],
  ],
  notPostcodes: [
    '0095',
    '000950',
  ],
  partialPostcodes: [
    '00',
    '00-9',
  ],
  formats: [
    [{ number: '1', street: 'ul. Marszałkowska', city: 'Warszawa', postcode: '00-624' }, 'ul. Marszałkowska 1, 00-624 Warszawa'],
  ],
})
