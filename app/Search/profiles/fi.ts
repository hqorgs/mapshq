import { defineProfile } from '../CountryProfile'

/** Finland. Finnish street types are canonical; Swedish names go to `name_alt`. */
export default defineProfile({
  code: 'FI',
  name: 'Finland',
  languages: ['fi', 'sv'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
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
