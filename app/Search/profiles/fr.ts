import { defineProfile } from '../CountryProfile'

/** France. */
export default defineProfile({
  code: 'FR',
  name: 'France',
  languages: ['fr'],
  numberPosition: 'first',
  template: '{number} {street} {unit}, {postcode} {city}',
  openingTypes: { r: 'rue' },
  // The register files the three largest cities by arrondissement: `Paris 5e Arrondissement`.
  townName: name => name.replace(/^(Paris|Lyon|Marseille) \d+er?e? Arrondissement$/, '$1'),
  // #416: 95.3-97.6% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
})
