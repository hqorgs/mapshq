import { defineProfile } from '../CountryProfile'

/** Berlin and Hamburg are Länder that are each one municipality. */
const CITY_STATES: Readonly<Record<string, string>> = { BE: 'Berlin', HH: 'Hamburg' }

/** What a register writes after a town's name: `Hannover, Landeshauptstadt`, `Adelebsen, Flecken` (#316). */
const TITLE = /, ?(\p{Lu}\p{Ll}*(stadt|flecken|bad|gemeinde)|Stadt|St\.|Flecken|Kurort|Kirchspiel)$/u
/** Two towns have it in front; Stadt Wehlen is called that. */
const TITLE_FIRST = /^Stadt (?=(Artern|Bleicherode)$)/

/** Germany. */
export default defineProfile({
  code: 'DE',
  name: 'Germany',
  languages: ['de'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  blockStreets: true,
  cityRegions: CITY_STATES,
  regionNames: {
    BB: ['Brandenburg'],
    BE: ['Berlin'],
    BW: ['Baden-Württemberg'],
    BY: ['Bayern', 'Bavaria'],
    HB: ['Bremen'],
    HE: ['Hessen', 'Hesse'],
    HH: ['Hamburg'],
    MV: ['Mecklenburg-Vorpommern'],
    NI: ['Niedersachsen', 'Lower Saxony'],
    NW: ['Nordrhein-Westfalen', 'North Rhine-Westphalia'],
    RP: ['Rheinland-Pfalz', 'Rhineland-Palatinate'],
    SH: ['Schleswig-Holstein'],
    SL: ['Saarland'],
    SN: ['Sachsen', 'Saxony'],
    ST: ['Sachsen-Anhalt', 'Saxony-Anhalt'],
    TH: ['Thüringen', 'Thuringia'],
  },
  townRegions: { BE: ['State of Berlin'] },
  // Berlin's register names the district (`Mitte`) and never the city.
  townName: (name, within) => CITY_STATES[within?.region ?? ''] ?? name.replace(TITLE, '').replace(TITLE_FIRST, ''),
  townNames: {
    Braunschweig: ['Brunswick'],
    Hannover: ['Hanover'],
    'Köln': ['Cologne'],
    'München': ['Munich'],
    'Nürnberg': ['Nuremberg'],
  },
  // #416: 90.5-94.6% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
})
