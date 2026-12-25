import { profileTable } from './table'

profileTable('ES', {
  streets: [
    ['Rambla Prim', 'rambla prim'],
    ['Calle de Alcalá', 'calle de alcala'],
    ['Gran Vía', 'gran via'],
    ['Paseo de la Castellana', 'po de la castellana'],
    ['Avenida Diagonal', 'ave diagonal'],
    ['Carrer de Balmes', 'calle de balmes'],
    ['Plaça de Catalunya', 'pl de catalunya'],
    ['Passeig de Gràcia', 'po de gracia'],
    ['Plaza Mayor', 'pl mayor'],
    ['Calle Mayor', 'calle mayor'],
    ['Ronda de Atocha', 'rda de atocha'],
    ['Carretera de Valencia', 'ctra de valencia'],
    ['Glorieta de Bilbao', 'gta de bilbao'],
    ['Rúa do Franco', 'rua do franco'],
    ['Avda. de la Constitución', 'ave de la constitucion'],
  ],
  queries: [
    ['rbla prim', 'rambla prim'],
    ['cta. san vicente', 'cuesta san vicente'],
    ['urb. los olivos', 'urbanizacion los olivos'],
    ['avda diagonal', 'ave diagonal'],
    ['pza mayor', 'pl mayor'],
    ['pº de la castellana', 'po de la castellana'],
  ],
  postcodes: [
    ['28013', '28013'],
    ['08002', '08002'],
    ['41001', '41001'],
    ['46001', '46001'],
    ['01001', '01001'],
  ],
  notPostcodes: [
    '53001',
    '00123',
    '2801',
  ],
  partialPostcodes: [
    '28',
  ],
  formats: [
    [{ number: '1', street: 'Calle de Alcalá', city: 'Madrid', postcode: '28013' }, 'Calle de Alcalá 1, 28013 Madrid'],
    [{ number: '5', street: 'Calle Mayor', unit: 'piso 3', city: 'Madrid', postcode: '28013' }, 'Calle Mayor 5, piso 3, 28013 Madrid'],
  ],
})
