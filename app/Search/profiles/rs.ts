import { defineProfile } from '../CountryProfile'

/** Serbia. */
export default defineProfile({
  code: 'RS',
  name: 'Serbia',
  languages: ['sr'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  // Cadastral municipalities of one town: `Topola (varošica)`, the town, and `Topola (selo)`, its village (#316).
  // Niš is five of them, each with its name in quotes: `Niš "Bubanj"`.
  townName: name => name.replace(/ \((grad|van grad|varoš|varošica|selo)\)$| "[^"]+"$/i, ''),
  optionalWords: { openingType: 'ul' },
  // The register names the cadastral municipality. These make up the city
  // itself; Surčin, Kaluđerica, Sremčica and the others around it are towns.
  cityDistricts: [{
    names: ['Beograd', 'Belgrade'],
    box: [20.2, 44.66, 20.66, 44.96],
    districts: [
      'Batajnica', 'Borča', 'Čukarica', 'Jajinci', 'Kneževac', 'Krnjača', 'Kumodraž', 'Mali Mokri Lug',
      'Mirijevo', 'Novi Beograd', 'Palilula', 'Rakovica Selo', 'Resnik', 'Savski Venac', 'Stara Rakovica', 'Stari Grad',
      'Veliki Mokri Lug', 'Višnjica', 'Voždovac', 'Vračar', 'Zemun', 'Zemun Polje', 'Zvezdara', 'Železnik',
    ],
  }, {
    // Nobody writes these three: Subotica is the town of an address there (#361).
    names: ['Subotica'],
    box: [19.58, 46.03, 19.76, 46.15],
    districts: ['Donji Grad', 'Novi Grad', 'Stari Grad'],
    isTown: true,
  }],
  // #416: 90.5-94.6% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
})
