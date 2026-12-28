import { defineProfile } from '../CountryProfile'

/** Finland. Finnish street types are canonical; Swedish names go to `name_alt`. */
export default defineProfile({
  code: 'FI',
  name: 'Finland',
  languages: ['fi', 'sv'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  // The town of Ii, which in capitals reads as a numeral.
  townName: name => name === 'II' ? 'Ii' : name,
  townNames: {
    Espoo: ['Esbo'],
    Helsinki: ['Helsingfors'],
    Porvoo: ['Borgå'],
    Tampere: ['Tammerfors'],
    Turku: ['Åbo'],
    Vaasa: ['Vasa'],
    Vantaa: ['Vanda'],
  },
  // #416: 95.3-97.6% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
})
