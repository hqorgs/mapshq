import { profileTable } from './table'

profileTable('RO', {
  streets: [
    ['Strada Lipscani', 'str lipscani'],
    ['Str. Lipscani', 'str lipscani'],
    ['Bulevardul Unirii', 'blvd unirii'],
    ['Bd. Unirii', 'blvd unirii'],
    ['Calea Victoriei', 'cal victoriei'],
    ['Piața Unirii', 'pl unirii'],
    ['Șoseaua Kiseleff', 'sos kiseleff'],
    ['Aleea Teiului', 'allee teiului'],
    ['Splaiul Independenței', 'spl independentei'],
    ['Intrarea Florilor', 'intr florilor'],
    ['Bulevardul Ștefan cel Mare', 'blvd stefan cel mare'],
    ['Strada Republicii', 'str republicii'],
    ['Str. Memorandumului', 'str memorandumului'],
  ],
  queries: [
    ['bdul unirii', 'blvd unirii'],
  ],
  postcodes: [
    ['030031', '030031'],
    ['010011', '010011'],
    ['400001', '400001'],
    ['700259', '700259'],
  ],
  notPostcodes: [
    '03003',
    '0300311',
  ],
  partialPostcodes: [
    '0300',
  ],
  formats: [
    [{ number: '5', street: 'Strada Lipscani', city: 'București', postcode: '030031' }, 'Strada Lipscani 5, București 030031'],
  ],
})
