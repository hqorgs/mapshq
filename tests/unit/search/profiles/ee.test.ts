import { profileTable } from './table'

profileTable('EE', {
  streets: [
    ['Pärnu maantee', 'parnu mnt'],
    ['Narva mnt', 'narva mnt'],
    ['Viru tänav', 'viru tn'],
    ['Tartu mnt', 'tartu mnt'],
    ['Pikk', 'pikk'],
    ['Estonia puiestee', 'estonia pst'],
    ['Õismäe tee', 'oismae tee'],
    ['Rävala pst', 'ravala pst'],
    ['Suur-Karja', 'suur karja'],
    ['Laikmaa', 'laikmaa'],
    ['Lai tn', 'lai tn'],
    ['Toompuiestee', 'toompuiestee'],
  ],
  queries: [
    ['parnu maantee', 'parnu mnt'],
    ['viru tanav', 'viru tn'],
  ],
  postcodes: [
    ['10111', '10111'],
    ['10145', '10145'],
    ['50090', '50090'],
    ['80010', '80010'],
    ['EE-10111', '10111'],
  ],
  notPostcodes: [
    '01011',
    '1011',
  ],
  partialPostcodes: [
    '101',
  ],
  formats: [
    [{ number: '10', street: 'Pärnu mnt', city: 'Tallinn', postcode: '10148' }, 'Pärnu mnt 10, 10148 Tallinn'],
  ],
})
