import { profileTable } from './table'

profileTable('GR', {
  streets: [
    ['Λεωφόρος Βασιλίσσης Σοφίας', 'ave vasilissis sofias'],
    ['Οδός Ερμού', 'odos ermou'],
    ['Ερμού', 'ermou'],
    ['Πλατεία Συντάγματος', 'pl syntagmatos'],
    ['Leof. Vasilissis Sofias', 'ave vasilissis sofias'],
    ['Πανεπιστημίου', 'panepistimiou'],
    ['Αιόλου', 'aiolou'],
    ['Οδός Αθηνάς', 'odos athinas'],
    ['Λεωφόρος Αλεξάνδρας', 'ave alexandras'],
    ['Πλατεία Αριστοτέλους', 'pl aristotelous'],
    ['Τσιμισκή', 'tsimiski'],
    ['Εγνατία', 'egnatia'],
    ['Μητροπόλεως', 'mitropoleos'],
  ],
  queries: [
    ['leoforos vasilissis sofias', 'ave vasilissis sofias'],
  ],
  postcodes: [
    ['106 71', '106 71'],
    ['10671', '106 71'],
    ['546 24', '546 24'],
    ['262 21', '262 21'],
    ['712 02', '712 02'],
  ],
  notPostcodes: [
    '906 71',
    '1067',
  ],
  partialPostcodes: [
    '106',
  ],
  formats: [
    [{ number: '1', street: 'Λεωφόρος Βασιλίσσης Σοφίας', city: 'Αθήνα', postcode: '10671' }, 'Λεωφόρος Βασιλίσσης Σοφίας 1, 106 71 Αθήνα'],
  ],
})
