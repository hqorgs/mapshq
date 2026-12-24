import { defineProfile } from '../CountryProfile'

/** Malta. Streets have a Maltese and an English name; both are in use. */
export default defineProfile({
  code: 'MT',
  name: 'Malta',
  languages: ['mt', 'en'],
  numberPosition: 'first',
  template: '{unit}, {number} {street}, {city} {postcode}',
})
