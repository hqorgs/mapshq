import { defineProfile } from '../CountryProfile'

/** Slovakia. */
export default defineProfile({
  code: 'SK',
  name: 'Slovakia',
  languages: ['sk'],
  numberPosition: 'last',
  registryNumbers: true,
  template: '{street} {number} {unit}, {postcode} {city}',
  optionalWords: { openingType: 'ul' },
  // The register numbers Prievidza's parts: `Prievidza II. Píly`.
  townName: name => name.replace(/^(\S.*?) [IVX]+\. \S.*$/, '$1'),
})
