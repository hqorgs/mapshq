import { profileTable } from './table'

profileTable('NO', {
  streets: [
    ['Karl Johans gate', 'karl johans gata'],
    ['Karl Johans gt.', 'karl johans gata'],
    ['Storgata', 'stor gata'],
    ['Bogstadveien', 'bogstad vej'],
    ['Kirkeveien', 'kirke vej'],
    ['Youngstorget', 'youngs torg'],
    ['Torggata', 'torg gata'],
    ['Dronningens gate', 'dronningens gata'],
    ['Bryggen', 'bryggen'],
    ['Olav Tryggvasons gate', 'olav tryggvasons gata'],
    ['Frognerveien', 'frogner vej'],
    ['Jernbanetorget', 'jernbane torg'],
    ['Rådhusplassen', 'radhus pl'],
    ['Munkegata', 'munke gata'],
  ],
  queries: [
    ['bogstadveien', 'bogstad vej'],
  ],
  postcodes: [
    ['0154', '0154'],
    ['5003', '5003'],
    ['7010', '7010'],
    ['9008', '9008'],
    ['N-0154', '0154'],
  ],
  notPostcodes: [
    '01545',
    '154',
  ],
  partialPostcodes: [
    '01',
  ],
  formats: [
    [{ number: '1', street: 'Karl Johans gate', city: 'Oslo', postcode: '0154' }, 'Karl Johans gate 1, 0154 Oslo'],
  ],
})
