import { defineProfile } from '../CountryProfile'

/** Switzerland. German street types are canonical, then French, then Italian; names in the other languages go to `name_alt`. */
export default defineProfile({
  code: 'CH',
  name: 'Switzerland',
  languages: ['de', 'fr', 'it'],
  numberPosition: 'last',
  neighbourGap: { meters: 600, within300m: 94.6 },
  numberParts: 'point',
  template: '{street} {number} {unit}, {postcode} {city}',
  // The post's numbered delivery areas: `Lausanne 26`, `Laax GR 2`, `Root D4` (#316).
  townName: name => name.replace(/ D?\d+$/, ''),
  openingTypes: { r: 'rue' },
  townNames: {
    Basel: ['Basle', 'Bâle'],
    Bern: ['Berne'],
    Fribourg: ['Freiburg'],
    'Genève': ['Geneva', 'Genf', 'Ginevra'],
    Luzern: ['Lucerne'],
    'Neuchâtel': ['Neuenburg'],
    Sion: ['Sitten'],
  },
})
