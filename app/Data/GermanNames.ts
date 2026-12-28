/**
 * German street names with their type written out (#432). The registers of North
 * Rhine-Westphalia and Mecklenburg-Western Pomerania shorten it: `Mommsenstr.`,
 * `Velper Str.`. Only what is shown changes: the normalizer reads both forms as
 * one, and the street id is made from the register's.
 */

/** `Str.` as a word of its own, or at the end of one. `Distr. Feldberg` is a forest district. */
const SHORT_TYPE = /(?<![\p{L}\d])([Ss])tr(?:\.|(?=$))(?!\p{L})|(?<=\p{L}{2})(?<!(?<!\p{L})[Dd]i)(s)tr(?:\.|(?=$))(?!\p{L})/gu

const writtenOut = (type: string) => (name: string): string =>
  name.replace(SHORT_TYPE, (_, word: string | undefined, end: string | undefined) => `${word ?? end}${type}`)

export const germanStreet = writtenOut('traße')
/** Switzerland and Liechtenstein have no ß. */
export const swissStreet = writtenOut('trasse')
