import { defineProfile } from '../CountryProfile'

/** United Kingdom. */
export default defineProfile({
  code: 'GB',
  name: 'United Kingdom',
  languages: ['en'],
  numberPosition: 'first',
  template: '{unit}, {number} {street}, {city} {postcode}',
  streetPostcodeArea: true,
  // The register names the borough (`City of Westminster`) for much of the city.
  cityRegions: { LONDON: 'London' },
})
