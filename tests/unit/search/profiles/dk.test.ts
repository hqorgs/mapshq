import { profileTable } from './table'

profileTable('DK', {
  streets: [
    ['Vesterbrogade', 'vesterbro gata'],
    ['Østerbrogade', 'osterbro gata'],
    ['Nørrebrogade', 'norrebro gata'],
    ['Amagerbrogade', 'amagerbro gata'],
    ['Kongens Nytorv', 'kongens nytorv'],
    ['Rådhuspladsen', 'radhus pl'],
    ['Frederiksberg Allé', 'frederiksberg allee'],
    ['Strandvejen', 'strand vej'],
    ['Gammel Kongevej', 'gammel konge vej'],
    ['Nyhavn', 'nyhavn'],
    ['Jagtvej', 'jagt vej'],
    ['Store Kongensgade', 'store kongens gata'],
    ['H.C. Andersens Boulevard', 'h c andersens boulevard'],
  ],
  queries: [
    ['vesterbrogade', 'vesterbro gata'],
    ['jagtvej', 'jagt vej'],
  ],
  postcodes: [
    ['1050', '1050'],
    ['1620', '1620'],
    ['8000', '8000'],
    ['2100', '2100'],
    ['DK-1050', '1050'],
  ],
  notPostcodes: [
    '0900',
    '10500',
  ],
  partialPostcodes: [
    '16',
  ],
  formats: [
    [{ number: '1', street: 'Vesterbrogade', city: 'København V', postcode: '1620' }, 'Vesterbrogade 1, 1620 København V'],
    [{ number: '3', street: 'Jagtvej', unit: '2. th', city: 'København N', postcode: '2200' }, 'Jagtvej 3, 2. th, 2200 København N'],
  ],
})
