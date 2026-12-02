import { profileTable } from './table'

profileTable('PT', {
  streets: [
    ['Rua Augusta', 'rua augusta'],
    ['R. Augusta', 'rua augusta'],
    ['Avenida da Liberdade', 'ave da liberdade'],
    ['Av. da Liberdade', 'ave da liberdade'],
    ['Praça do Comércio', 'pl do comercio'],
    ['Travessa do Carmo', 'trva do carmo'],
    ['Largo do Chiado', 'largo do chiado'],
    ['Calçada da Glória', 'calz da gloria'],
    ['Alameda dos Oceanos', 'allee dos oceanos'],
    ['Estrada de Benfica', 'estr de benfica'],
    ['Rua de Santa Catarina', 'rua de santa catarina'],
    ['Rua das Flores', 'rua das flores'],
    ['Praça da Liberdade', 'pl da liberdade'],
  ],
  queries: [
    ['pca do comercio', 'pl do comercio'],
  ],
  postcodes: [
    ['1100-148', '1100-148'],
    ['1100148', '1100-148'],
    ['4000-322', '4000-322'],
    ['3000-214', '3000-214'],
    ['9000-018', '9000-018'],
  ],
  notPostcodes: [
    '0100-148',
    '1100-14',
  ],
  partialPostcodes: [
    '1100',
    '1100-1',
  ],
  formats: [
    [{ number: '1', street: 'Rua Augusta', city: 'Lisboa', postcode: '1100-048' }, 'Rua Augusta 1, 1100-048 Lisboa'],
  ],
})
