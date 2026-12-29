import { defineProfile } from '../CountryProfile'

/** Switzerland. German street types are canonical, then French, then Italian; names in the other languages go to `name_alt`. */
export default defineProfile({
  code: 'CH',
  name: 'Switzerland',
  languages: ['de', 'fr', 'it'],
  numberPosition: 'last',
  numberParts: 'point',
  template: '{street} {number} {unit}, {postcode} {city}',
  // The post's numbered delivery areas: `Lausanne 26`, `Laax GR 2`, `Root D4` (#316).
  townName: name => name.replace(/ D?\d+$/, ''),
  openingTypes: { r: 'rue' },
  // The registers write it only for towns that share a name: `Buchs ZH`, never `Zürich ZH`.
  townRegions: {
    AG: ['Aargau'],
    AI: ['Appenzell Innerrhoden'],
    AR: ['Appenzell Ausserrhoden'],
    BE: ['Bern'],
    BL: ['Basel-Landschaft', 'Basel-Country'],
    BS: ['Basel-City', 'Basel-Stadt'],
    FR: ['Fribourg'],
    GE: ['Geneva'],
    GL: ['Glarus'],
    GR: ['Grisons'],
    JU: ['Jura'],
    LU: ['Lucerne'],
    NE: ['Neuchâtel'],
    NW: ['Nidwalden'],
    OW: ['Obwalden'],
    SG: ['Saint Gallen'],
    SH: ['Schaffhausen'],
    SO: ['Solothurn'],
    SZ: ['Schwyz'],
    TG: ['Thurgau'],
    TI: ['Ticino'],
    UR: ['Uri'],
    VD: ['Vaud'],
    VS: ['Valais'],
    ZG: ['Zug'],
    ZH: ['Zurich'],
  },
  townNames: {
    Basel: ['Basle', 'Bâle'],
    Bern: ['Berne'],
    Fribourg: ['Freiburg'],
    'Genève': ['Geneva', 'Genf', 'Ginevra'],
    Luzern: ['Lucerne'],
    'Neuchâtel': ['Neuenburg'],
    Sion: ['Sitten'],
  },
  // #416: 90.5-94.6% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
})
