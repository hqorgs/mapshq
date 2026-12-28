import { defineProfile } from '../CountryProfile'

/** Latvia. */
export default defineProfile({
  code: 'LV',
  name: 'Latvia',
  languages: ['lv'],
  numberPosition: 'last',
  neighbourGap: { meters: 600, within300m: 98.6 },
  namedHouses: true,
  numberParts: 'building',
  template: '{street} {number} {unit}, {city}, {postcode}',
})
