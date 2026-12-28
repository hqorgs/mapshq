import { defineProfile } from '../CountryProfile'

/** France. */
export default defineProfile({
  code: 'FR',
  name: 'France',
  languages: ['fr'],
  numberPosition: 'first',
  neighbourGap: { meters: 600, within300m: 96.5 },
  template: '{number} {street} {unit}, {postcode} {city}',
  openingTypes: { r: 'rue' },
  // The register files the three largest cities by arrondissement: `Paris 5e Arrondissement`.
  townName: name => name.replace(/^(Paris|Lyon|Marseille) \d+er?e? Arrondissement$/, '$1'),
})
