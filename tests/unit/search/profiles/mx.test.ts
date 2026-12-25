import { profileTable } from './table'

profileTable('MX', {
  streets: [
    ['Cerrada de la Paz', 'cerrada de la paz'],
    ['Avenida Paseo de la Reforma', 'ave po de la reforma'],
    ['Calle Madero', 'calle madero'],
    ['Avenida Insurgentes Sur', 'ave insurgentes sur'],
    ['Calzada de Tlalpan', 'calz de tlalpan'],
    ['Boulevard Miguel de Cervantes Saavedra', 'blvd miguel de cervantes saavedra'],
    ['Privada de los Pinos', 'priv de los pinos'],
    ['Callejón del Beso', 'cjon del beso'],
    ['Av. Juárez', 'ave juarez'],
    ['Calle 60', 'calle 60'],
    ['Eje Central Lázaro Cárdenas', 'eje central lazaro cardenas'],
    ['Plaza de la Constitución', 'pl de la constitucion'],
    ['Avenida Chapultepec', 'ave chapultepec'],
  ],
  queries: [
    ['cda. de la paz', 'cerrada de la paz'],
    ['prol. reforma', 'prolongacion reforma'],
    ['cto. interior', 'circuito interior'],
    ['av insurgentes sur', 'ave insurgentes sur'],
    ['calz de tlalpan', 'calz de tlalpan'],
  ],
  postcodes: [
    ['06600', '06600'],
    ['64000', '64000'],
    ['44100', '44100'],
    ['01000', '01000'],
    ['97000', '97000'],
  ],
  notPostcodes: [
    '6600',
    '066000',
    'ABCDE',
  ],
  partialPostcodes: [
    '066',
  ],
  formats: [
    [{ number: '222', street: 'Avenida Paseo de la Reforma', city: 'Ciudad de México', state: 'CDMX', postcode: '06600' }, 'Avenida Paseo de la Reforma 222, 06600 Ciudad de México, CDMX'],
    [{ number: '1', street: 'Calle Madero', unit: 'Int. 4', city: 'Ciudad de México', postcode: '06000' }, 'Calle Madero 1 Int. 4, 06000 Ciudad de México'],
  ],
})
