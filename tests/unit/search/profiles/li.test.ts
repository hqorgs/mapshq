import { profileTable } from './table'

profileTable('LI', {
  streets: [
    ['Städtle', 'stadtle'],
    ['Äulestrasse', 'aule str'],
    ['Landstrasse', 'land str'],
    ['Kirchstrasse', 'kirch str'],
    ['Feldkircher Strasse', 'feldkircher str'],
    ['Zollstrasse', 'zoll str'],
    ['Austrasse', 'austrasse'],
    ['Peter-Kaiser-Platz', 'peter kaiser pl'],
    ['Herrengasse', 'herren gasse'],
    ['Im Rietacker', 'im rietacker'],
    ['Poststrasse', 'post str'],
    ['Bahnstrasse', 'bahn str'],
  ],
  queries: [
    ['aulestr', 'aule str'],
  ],
  postcodes: [
    ['9490', '9490'],
    ['9494', '9494'],
    ['9495', '9495'],
    ['9496', '9496'],
    ['FL-9490', '9490'],
  ],
  notPostcodes: [
    '9484',
    '9499',
    '8490',
  ],
  partialPostcodes: [
    '94',
  ],
  formats: [
    [{ number: '1', street: 'Städtle', city: 'Vaduz', postcode: '9490' }, 'Städtle 1, 9490 Vaduz'],
  ],
})
