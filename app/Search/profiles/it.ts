import { defineProfile } from '../CountryProfile'

/** Italy. Italian street types are canonical; German names in South Tyrol go to `name_alt`. */
export default defineProfile({
  code: 'IT',
  name: 'Italy',
  languages: ['it', 'de'],
  numberPosition: 'last',
  neighbourGap: { meters: 600, within300m: 90.9 },
  // Poste Italiane's address specification: `Viale Mazzini 12/E`.
  unitStyle: 'slash',
  template: '{street} {number} {unit}, {postcode} {city}, {state}',
  codeFollowsCity: true,
  openingTypes: { v: 'via' },
  townNames: {
    Bolzano: ['Bozen'],
    Bressanone: ['Brixen'],
    Brunico: ['Bruneck'],
    Firenze: ['Florence'],
    Genova: ['Genoa'],
    Mantova: ['Mantua'],
    Merano: ['Meran'],
    Milano: ['Milan'],
    Napoli: ['Naples'],
    Padova: ['Padua'],
    Roma: ['Rome'],
    Siracusa: ['Syracuse'],
    Torino: ['Turin'],
    Venezia: ['Venice'],
  },
})
