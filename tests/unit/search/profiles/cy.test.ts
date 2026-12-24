import { profileTable } from './table'

profileTable('CY', {
  streets: [
    ['Λεωφόρος Μακαρίου', 'ave makariou'],
    ['Οδός Λήδρας', 'odos lidras'],
    ['Λήδρας', 'lidras'],
    ['Πλατεία Ελευθερίας', 'pl elevtherias'],
    ['Ledra Street', 'ledra st'],
    ['Finikoudes Avenue', 'finikoudes ave'],
    ['Leoforos Archiepiskopou Makariou III', 'ave archiepiskopou makariou iii'],
    ['Atatürk Caddesi', 'ataturk cad'],
    ['Girne Cad.', 'girne cad'],
    ['Arasta Sokak', 'arasta sok'],
  ],
  queries: [
    ['ledra street', 'ledra st'],
    ['girne caddesi', 'girne cad'],
  ],
  postcodes: [
    ['1010', '1010'],
    ['6023', '6023'],
    ['CY 8010', '8010'],
  ],
  notPostcodes: [
    '0101',
    '101',
    '10101',
  ],
  partialPostcodes: [
    '60',
  ],
  formats: [
    [{ number: '10', street: 'Λήδρας', city: 'Λευκωσία', postcode: '1010' }, 'Λήδρας 10, 1010 Λευκωσία'],
  ],
})
