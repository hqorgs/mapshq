/**
 * German street names with their type written out (#432). The registers of North
 * Rhine-Westphalia and Mecklenburg-Western Pomerania shorten it: `Mommsenstr.`,
 * `Velper Str.`. Only what is shown changes: the normalizer reads both forms as
 * one, and the street id is made from the register's.
 *
 * Forest districts of Baden are `Distr. Feldberg`, a Distrikt. Wetzlar's register
 * writes its own code of the part of the town behind the street, which stands
 * on no sign: `Gartenstraße (NG)`. Most of those parts have a postcode of their own.
 */

/** `Str.` as a word of its own, or at the end of one. `Distr. Feldberg` is a forest district. */
const SHORT_TYPE = /(?<![\p{L}\d])([Ss])tr(?:\.|(?=$))(?!\p{L})|(?<=\p{L}{2})(?<!(?<!\p{L})[Dd]i)(s)tr(?:\.|(?=$))(?!\p{L})/gu

/** `rest` is what follows the first letter of the type, which keeps its case. */
function writtenOut(name: string, rest: string): string {
  return name.replace(SHORT_TYPE, (_, word: string | undefined, end: string | undefined) => `${word ?? end}${rest}`)
}

export const germanStreet = (name: string): string => writtenOut(name, 'traße')
  .replace(/(?<!\p{L})([Dd]istr)\.\s*(?=[\p{L}\d])/gu, '$1ikt ')
  .replace(/(?<=\p{L}.*) \(\p{Lu}{2}\)$/u, '')
/** Switzerland and Liechtenstein have no ß. */
export const swissStreet = (name: string): string => writtenOut(name, 'trasse')
