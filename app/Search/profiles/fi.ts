import { defineProfile } from '../CountryProfile'

/** Finland. Finnish street types are canonical; Swedish names go to `name_alt`. */
export default defineProfile({
  code: 'FI',
  name: 'Finland',
  languages: ['fi', 'sv'],
  numberPosition: 'last',
  neighbourGap: { meters: 600, within300m: 95.3 },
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
})
