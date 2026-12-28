import { defineProfile } from '../CountryProfile'

/** Portugal. */
export default defineProfile({
  code: 'PT',
  name: 'Portugal',
  languages: ['pt'],
  numberPosition: 'last',
  numberParts: 'lot',
  unitStyle: 'side',
  // The register leaves the small words out: `RUA PAZ` for Rua da Paz, `RUA 25 ABRIL` (#321).
  optionalWords: { between: ['de', 'do', 'da', 'dos', 'das', 'd'] },
  // Titles, which the data writes out (`Rua Doutor Rui Rosa`). A `D` is Dom or Dona, and is a word a search may have too many.
  shortEndings: new Map([
    ['alm', 'almirante'], ['arq', 'arquiteto'], ['brig', 'brigadeiro'], ['cap', 'capitao'], ['cmdt', 'comandante'], ['cmte', 'comandante'], ['comend', 'comendador'], ['cons', 'conselheiro'], ['cor', 'coronel'],
    ['dr', 'doutor'], ['dra', 'doutora'], ['dq', 'duque'], ['emb', 'embaixador'], ['eng', 'engenheiro'], ['fr', 'frei'], ['gen', 'general'], ['inf', 'infante'],
    ['mons', 'monsenhor'], ['mq', 'marques'], ['nsa', 'nossa'], ['pe', 'padre'], ['pres', 'presidente'], ['prof', 'professor'], ['qta', 'quinta'], ['s', 'sao'], ['sarg', 'sargento'], ['sr', 'senhor'],
    ['sra', 'senhora'], ['sta', 'santa'], ['sto', 'santo'], ['ten', 'tenente'], ['visc', 'visconde'],
  ]),
  // The post tells towns of one name apart by a code of their municipality: `MARMELEIRA RMR`. `CARREGAL DO SAL` and `MEIA VIA` end in words.
  townName: name => name.replace(/(?<=\S)(?<!\b(?:D[AEO]|D[AO]S)) (?!(?:AVE|BOA|BOM|FOZ|LUZ|MAR|MEL|REI|RIO|SAL|SOL|SUL|VIA)$)[A-Z]{3}$/, ''),
  template: '{street} {number} {unit}, {postcode} {city}',
})
