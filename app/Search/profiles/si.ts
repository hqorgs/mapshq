import { defineProfile } from '../CountryProfile'

/** The Italian or Hungarian half of a post office's name: `Koper - Capodistria`. The parts of Ljubljana (`Ljubljana - Polje`) are names of their own. */
const OTHER_LANGUAGE = / - (?:Ancarano|Capodistria|Dobronak|Hodos|Isola|Lendva|Pártosfalva|Pirano|Portorose|Sicciole)$/

/** Slovenia. */
export default defineProfile({
  code: 'SI',
  name: 'Slovenia',
  languages: ['sl'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  // `Sv. Ana v Slov. goricah`, as the post's register shortens it (#344).
  townName: name => name
    .replace(OTHER_LANGUAGE, '')
    .replace(/^Sv\. ?(?=(?:Ana|Trojica)\b)/, 'Sveta ')
    .replace(/^Sv\. ?/, 'Sveti ')
    .replace(/ v Slov\. goricah$/, ' v Slovenskih goricah'),
})
