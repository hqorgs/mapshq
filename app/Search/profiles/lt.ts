import { defineProfile } from '../CountryProfile'

/**
 * The country's 103 towns, by the genitive the address register writes them
 * in (`Vilniaus m.`, of the town of Vilnius). Checked against GeoNames by
 * name and position. Villages (`k.`) and townships (`mstl.`) keep the
 * genitive, which is how the post writes them.
 */
const TOWNS: Readonly<Record<string, string>> = {
  Akmenės: 'Akmenė', Alytaus: 'Alytus', Anykščių: 'Anykščiai', Ariogalos: 'Ariogala',
  'Baltosios Vokės': 'Baltoji Vokė', Birštono: 'Birštonas', Biržų: 'Biržai', Daugų: 'Daugai',
  Druskininkų: 'Druskininkai', Dusetų: 'Dusetos', Dūkšto: 'Dūkštas', Eišiškių: 'Eišiškės', Elektrėnų: 'Elektrėnai',
  Ežerėlio: 'Ežerėlis', Gargždų: 'Gargždai', Garliavos: 'Garliava', Gelgaudiškio: 'Gelgaudiškis',
  Grigiškių: 'Grigiškės', Ignalinos: 'Ignalina', Jiezno: 'Jieznas', Jonavos: 'Jonava', Joniškio: 'Joniškis',
  Joniškėlio: 'Joniškėlis', Jurbarko: 'Jurbarkas', Kaišiadorių: 'Kaišiadorys', Kalvarijos: 'Kalvarija',
  Kauno: 'Kaunas', Kavarsko: 'Kavarskas', 'Kazlų Rūdos': 'Kazlų Rūda', Kelmės: 'Kelmė', Klaipėdos: 'Klaipėda',
  Kretingos: 'Kretinga', 'Kudirkos Naumiesčio': 'Kudirkos Naumiestis', Kupiškio: 'Kupiškis', Kuršėnų: 'Kuršėnai',
  Kybartų: 'Kybartai', Kėdainių: 'Kėdainiai', Lazdijų: 'Lazdijai', Lentvario: 'Lentvaris', Linkuvos: 'Linkuva',
  Marijampolės: 'Marijampolė', Mažeikių: 'Mažeikiai', Molėtų: 'Molėtai', 'Naujosios Akmenės': 'Naujoji Akmenė',
  Nemenčinės: 'Nemenčinė', Neringos: 'Neringa', Obelių: 'Obeliai', Pabradės: 'Pabradė', Pagėgių: 'Pagėgiai',
  Pakruojo: 'Pakruojis', Palangos: 'Palanga', Pandėlio: 'Pandėlys', Panemunės: 'Panemunė', Panevėžio: 'Panevėžys',
  Pasvalio: 'Pasvalys', Plungės: 'Plungė', Priekulės: 'Priekulė', Prienų: 'Prienai', Radviliškio: 'Radviliškis',
  Ramygalos: 'Ramygala', Raseinių: 'Raseiniai', Rietavo: 'Rietavas', Rokiškio: 'Rokiškis', Rūdiškių: 'Rūdiškės',
  Salantų: 'Salantai', Sedos: 'Seda', Simno: 'Simnas', Skaudvilės: 'Skaudvilė', Skuodo: 'Skuodas',
  Smalininkų: 'Smalininkai', Subačiaus: 'Subačius', Tauragės: 'Tauragė', Telšių: 'Telšiai', Trakų: 'Trakai',
  Troškūnų: 'Troškūnai', Tytuvėnų: 'Tytuvėnai', Ukmergės: 'Ukmergė', Utenos: 'Utena', Užvenčio: 'Užventis',
  Vabalninko: 'Vabalninkas', Varnių: 'Varniai', Varėnos: 'Varėna', Veisiejų: 'Veisiejai', Ventos: 'Venta',
  Viekšnių: 'Viekšniai', Vievio: 'Vievis', Vilkaviškio: 'Vilkaviškis', Vilkijos: 'Vilkija', Vilniaus: 'Vilnius',
  Virbalio: 'Virbalis', Visagino: 'Visaginas', Zarasų: 'Zarasai', Šakių: 'Šakiai', Šalčininkų: 'Šalčininkai',
  Šeduvos: 'Šeduva', Šiaulių: 'Šiauliai', Šilalės: 'Šilalė', Šilutės: 'Šilutė', Širvintų: 'Širvintos',
  Švenčionių: 'Švenčionys', Švenčionėlių: 'Švenčionėliai', Žagarės: 'Žagarė', Žiežmarių: 'Žiežmariai',
}

/** Lithuania. */
export default defineProfile({
  code: 'LT',
  name: 'Lithuania',
  languages: ['lt'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  townName: name => name.endsWith(' m.') ? TOWNS[name.slice(0, -3)] ?? name : name,
  // #416: 90.5-94.6% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
})
