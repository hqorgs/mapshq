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
  // #416: 90.5-94.6% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
  openingTypes: { r: 'rue' },
  // Quebec's register writes `rue Sherbrooke O`.
  words: { ...NORTH_AMERICAN_DIRECTIONALS, ...FRENCH_DIRECTIONALS },
  // The register's symbols are written out while staging (#317); people type these for them.
  shortEndings: new Map([
    ['cg', 'crossing'], ['ctr', 'centre'], ['cv', 'cove'], ['ext', 'extension'], ['gdns', 'gardens'], ['grn', 'green'], ['hts', 'heights'],
    ['landng', 'landing'], ['lndg', 'landing'], ['mnr', 'manor'], ['mtn', 'mountain'], ['pk', 'park'], ['pt', 'point'], ['pvt', 'private'],
    ['prom', 'promenade'], ['siderd', 'sideroad'], ['sdrd', 'sideroad'], ['tline', 'townline'], ['vlg', 'village'], ['xing', 'crossing'],
  ]),
  // The register names the town of the post, and cities that merged with their neighbours have
  // several (#324): Toronto has 501,000 addresses under its own name and 802,000 under five others.
  // The towns are the ones the register uses in 2026-12-16.0, placed by GeoNames' census division;
  // for Halifax, a county in size, those around the harbour.
  cityDistricts: [
    {
      names: ['Toronto'],
      box: [-79.65, 43.57, -79.1, 43.86],
      districts: [
        'East York', 'Etobicoke', 'North York', 'Scarborough', 'York',
      ],
    },
    {
      names: ['Ottawa'],
      box: [-76.37, 44.95, -75.23, 45.55],
      districts: [
        'Carlsbad Springs', 'Carp', 'Cumberland', 'Dunrobin', 'Edwards', 'Gloucester', 'Greely', 'Kanata', 'Kars',
        'Kinburn', 'Manotick', 'Metcalfe', 'Munster', 'Navan', 'Nepean', 'North Gower', 'Orléans', 'Osgoode',
        'Richmond', 'Rockcliffe', 'Stittsville', 'Vanier', 'Vars', 'Woodlawn',
      ],
    },
    {
      names: ['Hamilton'],
      box: [-80.26, 43.04, -79.6, 43.5],
      districts: [
        'Ancaster', 'Binbrook', 'Carlisle', 'Dundas', 'Freelton', 'Hannon', 'Jerseyville', 'Lynden', 'Millgrove',
        'Mount Hope', 'Sheffield', 'Stoney Creek', 'Waterdown',
      ],
    },
    {
      names: ['Halifax'],
      box: [-63.95, 44.43, -63.25, 44.92],
      districts: [
        'Beaver Bank', 'Bedford', 'Beechville', 'Boutiliers Point', 'Brookside', 'Cole Harbour', 'Cow Bay',
        'Dartmouth', 'East Preston', 'Eastern Passage', 'Fall River', 'Hammonds Plains', 'Harrietsfield',
        'Hatchet Lake', 'Herring Cove', 'Hubley', 'Lake Echo', 'Lake Loon', 'Lakeside', 'Lawrencetown',
        'Lower Sackville', 'Lucasville', 'Middle Sackville', 'Mineville', 'North Preston', 'Porters Lake',
        'Stillwater Lake', 'Tantallon', 'Terence Bay', 'Timberlea', 'Upper Hammonds Plains', 'Upper Sackville',
        'Upper Tantallon', 'Waverley', 'Wellington', 'Westphal', 'Whites Lake', 'Williamswood', 'Windsor Junction',
      ],
    },
    {
      names: ['Sudbury', 'Greater Sudbury'],
      box: [-81.65, 46.2, -80.5, 46.85],
      districts: [
        'Azilda', 'Capreol', 'Chelmsford', 'Coniston', 'Copper Cliff', 'Falconbridge', 'Garson', 'Hanmer', 'Levack',
        'Lively', 'Onaping', 'Skead', 'Sudbury', 'Val Caron', 'Val Therese', 'Wahnapitae', 'Whitefish',
      ],
    },
    {
      names: ['Chatham-Kent'],
      box: [-82.6, 42.0, -81.6, 42.8],
      districts: [
        'Blenheim', 'Bothwell', 'Chatham', 'Dover Centre', 'Dresden', 'Kent Bridge', 'Merlin', 'Pain Court',
        'Ridgetown', 'Thamesville', 'Tilbury', 'Wallaceburg', 'Wheatley',
      ],
    },
    {
      names: ['Kawartha Lakes'],
      box: [-79.2, 44.05, -78.4, 44.85],
      districts: [
        'Bethany', 'Bobcaygeon', 'Burnt River', 'Coboconk', 'Dunsford', 'Fenelon Falls', 'Janetville', 'Kirkfield',
        'Lindsay', 'Little Britain', 'Norland', 'Oakwood', 'Omemee', 'Pontypool', 'Reaboro', 'Woodville',
      ],
    },
  ],
  streetsByRegionCode: true,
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
