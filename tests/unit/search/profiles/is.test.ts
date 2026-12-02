import { profileTable } from './table'

profileTable('IS', {
  streets: [
    ['Laugavegur', 'lauga vej'],
    ['Skólavörðustígur', 'skolavordustigur'],
    ['Þingholtsstræti', 'thingholts str'],
    ['Austurstræti', 'austur str'],
    ['Hverfisgata', 'hverfis gata'],
    ['Bankastræti', 'banka str'],
    ['Suðurgata', 'sudur gata'],
    ['Hringbraut', 'hringbraut'],
    ['Tryggvagata', 'tryggva gata'],
    ['Lækjargata', 'laekjar gata'],
    ['Borgartún', 'borgartun'],
    ['Vesturgata', 'vestur gata'],
  ],
  queries: [
    ['laugavegur', 'lauga vej'],
    ['austurstraeti', 'austur str'],
  ],
  postcodes: [
    ['101', '101'],
    ['105', '105'],
    ['600', '600'],
    ['IS-101', '101'],
    ['220', '220'],
  ],
  notPostcodes: [
    '1010',
    '010',
  ],
  partialPostcodes: [
    '10',
  ],
  formats: [
    [{ number: '1', street: 'Laugavegur', city: 'Reykjavík', postcode: '101' }, 'Laugavegur 1, 101 Reykjavík'],
  ],
})
