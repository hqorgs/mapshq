import { defineProfile } from '../CountryProfile'
import { FRENCH_DIRECTIONALS, NORTH_AMERICAN_DIRECTIONALS } from './languages'

/**
 * Canada. English street types are canonical and French forms resolve to
 * the same canonical forms (`avenue`, `av` and `ave` all become `ave`), so a
 * Quebec street is found whichever way it is typed; a street's name in the
 * other official language goes to `name_alt`.
 */
export default defineProfile({
  code: 'CA',
  name: 'Canada',
  languages: ['en', 'fr'],
  numberPosition: 'first',
  template: '{number} {street} {unit}, {city}, {state} {postcode}',
  streetPostcodeArea: true,
  // Quebec's register writes `rue Sherbrooke O`.
  words: { ...NORTH_AMERICAN_DIRECTIONALS, ...FRENCH_DIRECTIONALS },
  regions: {
    AB: 'Alberta',
    BC: 'British Columbia',
    MB: 'Manitoba',
    NB: 'New Brunswick',
    NL: 'Newfoundland and Labrador',
    NS: 'Nova Scotia',
    NT: 'Northwest Territories',
    NU: 'Nunavut',
    ON: 'Ontario',
    PE: 'Prince Edward Island',
    QC: 'Quebec',
    SK: 'Saskatchewan',
    YT: 'Yukon',
  },
})
