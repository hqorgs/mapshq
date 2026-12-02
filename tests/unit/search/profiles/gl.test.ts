import { profileTable } from './table'

profileTable('GL', {
  streets: [
    ['Aqqusinersuaq', 'aqqusinersuaq'],
    ['Hans Egedesvej', 'hans egedes vej'],
    ['Imaneq', 'imaneq'],
    ['Skibshavnsvej', 'skibshavns vej'],
    ['Issortarfimmut', 'issortarfimmut'],
    ['Jens Kreutzmannip Aqqusia', 'jens kreutzmannip aqqusia'],
    ['Qullilerfik', 'qullilerfik'],
    ['Sipisaq Kangilleq', 'sipisaq kangilleq'],
    ['Nuussuaq', 'nuussuaq'],
    ['Siaqqinneq', 'siaqqinneq'],
    ['Kongevejen', 'konge vej'],
    ['Tuapannguit', 'tuapannguit'],
  ],
  queries: [
    ['hans egedes vej', 'hans egedes vej'],
  ],
  postcodes: [
    ['3900', '3900'],
    ['3911', '3911'],
    ['3913', '3913'],
    ['3920', '3920'],
    ['3952', '3952'],
  ],
  notPostcodes: [
    '2100',
    '39000',
  ],
  partialPostcodes: [
    '39',
  ],
  formats: [
    [{ number: '4', street: 'Aqqusinersuaq', city: 'Nuuk', postcode: '3900' }, 'Aqqusinersuaq 4, 3900 Nuuk'],
  ],
})
