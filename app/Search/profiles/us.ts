import type { TownWithin } from '../CountryProfile'
import { defineProfile } from '../CountryProfile'
import { NORTH_AMERICAN_DIRECTIONALS } from './languages'
import { US_TYPES_AFTER, US_TYPES_IN_REGISTERS } from './usStreetTypes'

/** Short forms that are words of their own inside a name: Joan of Arc, Fry Boulevard, La Via, Sta (Santa) Maria. */
const WORDS_TOO = new Set(['arc', 'fry', 'is', 'sta', 'un', 'via'])

/** Names that only look like a title, by state. */
const TITLE_IN_NAME: Readonly<Record<string, readonly string[]>> = {
  AZ: ['village of oak creek'],
  CA: ['city of industry'],
  IN: ['town of pines'],
  MO: ['village of four seasons'],
  NM: ['city of the sun'],
  NY: ['village of the branch'],
}

/**
 * A town without its legal title (#304): some counties of Wisconsin and other
 * states give `City of Madison` and `Village of Waunakee`. A `Township of` is
 * left alone, because New Jersey has a town of the same name next to many.
 */
function townName(name: string, within?: TownWithin): string {
  const town = /^(?:city|town|village|borough) of (\S.*)$/i.exec(name.trim())?.[1]
  // The city is officially Angels; its people and the post say Angels Camp.
  if (town?.toLowerCase() === 'angels' && within?.region?.toUpperCase() === 'CA')
    return 'Angels Camp'
  return !town || TITLE_IN_NAME[within?.region?.toUpperCase() ?? '']?.includes(name.trim().toLowerCase()) ? name : town
}

/** United States. Street types follow USPS Publication 28 abbreviations. */
export default defineProfile({
  code: 'US',
  name: 'United States',
  languages: ['en'],
  numberPosition: 'first',
  template: '{number} {street} {unit}, {city}, {state} {postcode}',
  unitMark: '#',
  districtIsPlace: false,
  // #416: 95.8% within 300 m at 300-600 m, 90.3% at 600-1,000 m (registers).
  maxInterpolationGapMeters: 1000,
  townName,
  words: NORTH_AMERICAN_DIRECTIONALS,
  shortEndings: new Map([...[...US_TYPES_AFTER].filter(([form]) => !WORDS_TOO.has(form)), ...US_TYPES_IN_REGISTERS]),
  // `Oak Wy`: Wyoming in a query, but not at the end of a street's own name. The others are Alameda and Kern
  // County's (`Casita Te`, `Himalaya Cm`), and nothing people type.
  nameEndings: { wy: 'way', ci: 'cir', cm: 'common', hw: 'hwy', hy: 'hwy', te: 'ter', tl: 'trl' },
  streetsByRegionCode: true,
  joinsVowelMarks: true,
  regions: {
    AL: 'Alabama',
    AK: 'Alaska',
    AZ: 'Arizona',
    AR: 'Arkansas',
    CA: 'California',
    CO: 'Colorado',
    CT: 'Connecticut',
    DE: 'Delaware',
    DC: 'District of Columbia',
    FL: 'Florida',
    GA: 'Georgia',
    HI: 'Hawaii',
    ID: 'Idaho',
    IL: 'Illinois',
    IN: 'Indiana',
    IA: 'Iowa',
    KS: 'Kansas',
    KY: 'Kentucky',
    LA: 'Louisiana',
    ME: 'Maine',
    MD: 'Maryland',
    MA: 'Massachusetts',
    MI: 'Michigan',
    MN: 'Minnesota',
    MS: 'Mississippi',
    MO: 'Missouri',
    MT: 'Montana',
    NE: 'Nebraska',
    NV: 'Nevada',
    NH: 'New Hampshire',
    NJ: 'New Jersey',
    NM: 'New Mexico',
    NY: 'New York',
    NC: 'North Carolina',
    ND: 'North Dakota',
    OH: 'Ohio',
    OK: 'Oklahoma',
    OR: 'Oregon',
    PA: 'Pennsylvania',
    RI: 'Rhode Island',
    SC: 'South Carolina',
    SD: 'South Dakota',
    TN: 'Tennessee',
    TX: 'Texas',
    UT: 'Utah',
    VT: 'Vermont',
    VA: 'Virginia',
    WA: 'Washington',
    WV: 'West Virginia',
    WI: 'Wisconsin',
    WY: 'Wyoming',
    PR: 'Puerto Rico',
    GU: 'Guam',
    VI: 'U.S. Virgin Islands',
    AS: 'American Samoa',
    MP: 'Northern Mariana Islands',
  },
})
