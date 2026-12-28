import { defineProfile } from '../CountryProfile'

/** Belgium. French street types are canonical; Dutch and German names and abbreviations resolve to the same canonical forms, and the build puts the other language's name in `name_alt`. */
export default defineProfile({
  code: 'BE',
  name: 'Belgium',
  languages: ['fr', 'nl', 'de'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  // bpost, "Tout sur les adresses": `Rue de la Senne 32 bte 20`, and `bus` in Dutch.
  unitStyle: 'box',
  openingTypes: { r: 'rue' },
  townNames: {
    Antwerpen: ['Antwerp', 'Anvers'],
    Brugge: ['Bruges'],
    Bruxelles: ['Brussels', 'Brussel', 'Brüssel'],
    Gent: ['Ghent', 'Gand'],
    Ixelles: ['Elsene'],
    Kortrijk: ['Courtrai'],
    Leuven: ['Louvain'],
    'Liège': ['Luik', 'Lüttich'],
    Mechelen: ['Malines'],
    Mons: ['Bergen'],
    Namur: ['Namen'],
    Oostende: ['Ostend', 'Ostende'],
    Schaerbeek: ['Schaarbeek'],
    Tournai: ['Doornik'],
    Uccle: ['Ukkel'],
  },
  // #416: 95.3-97.6% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
})
