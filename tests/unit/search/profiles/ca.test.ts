import { profileTable } from './table'

profileTable('CA', {
  streets: [
    ['Rue Sainte-Catherine Ouest', 'rue ste catherine ouest'],
    ['Boulevard René-Lévesque Est', 'blvd rene levesque est'],
    ['Avenue du Parc', 'ave du parc'],
    ['Chemin de la Côte-des-Neiges', 'ch de la cote des neiges'],
    ['Yonge Street', 'yonge st'],
    ['Bloor Street West', 'bloor st w'],
    ['Granville Street', 'granville st'],
    ['Wellington Street', 'wellington st'],
    ['Sussex Drive', 'sussex dr'],
    ['Portage Avenue', 'portage ave'],
    ['Rue Saint-Jean', 'rue st jean'],
    ['Place d\'Youville', 'pl d youville'],
    ['Spadina Crescent', 'spadina cres'],
    ['Jasper Avenue', 'jasper ave'],
  ],
  queries: [
    ['av du parc', 'ave du parc'],
    ['boul rene levesque est', 'blvd rene levesque est'],
    ['bloor st w', 'bloor st w'],
  ],
  postcodes: [
    ['K1A 0B1', 'K1A 0B1'],
    ['k1a0b1', 'K1A 0B1'],
    ['H3B 4W8', 'H3B 4W8'],
    ['M5V 3L9', 'M5V 3L9'],
    ['V6B 1A1', 'V6B 1A1'],
    ['T5J 0N3', 'T5J 0N3'],
  ],
  notPostcodes: [
    'D1A 0B1',
    'K1A 0B',
    '12345',
  ],
  partialPostcodes: [
    'K1A',
    'K1A 0',
  ],
  formats: [
    [{ number: '24', street: 'Sussex Drive', city: 'Ottawa', state: 'ON', postcode: 'K1M 1M4' }, '24 Sussex Drive, Ottawa, ON K1M 1M4'],
    [{ number: '1000', street: 'Rue De La Gauchetière Ouest', city: 'Montréal', state: 'QC', postcode: 'h3b4w5' }, '1000 Rue De La Gauchetière Ouest, Montréal, QC H3B 4W5'],
  ],
})
