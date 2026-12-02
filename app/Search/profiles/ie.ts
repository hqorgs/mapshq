import { defineProfile } from '../CountryProfile'

/** Ireland. English street types are canonical; Irish names go to `name_alt`. */
export default defineProfile({
  code: 'IE',
  name: 'Ireland',
  languages: ['en', 'ga'],
  numberPosition: 'first',
  template: '{unit}, {number} {street}, {city}, {postcode}',
})
