import { defineProfile } from '../CountryProfile'

/** United Kingdom. */
export default defineProfile({
  code: 'GB',
  name: 'United Kingdom',
  languages: ['en'],
  numberPosition: 'first',
  template: '{unit}, {number} {street}, {city} {postcode}',
})
