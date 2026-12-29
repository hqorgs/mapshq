/**
 * The short names people write for their big cities (#461): `sthlm` for
 * Stockholm, `ffm` for Frankfurt am Main. They are read as the town before the
 * engine sees them, for it would search them by their letters.
 */
import type { PlainRegion } from './closingRegion'
import type { Token, TokenizedQuery } from './types'
import { foldText } from '../normalize'

/**
 * Per country, the short name to the town's in its register. Only what begins
 * no other word there: `tre` is Tampere and Tredjeholmen, `philly` a street too.
 */
const SHORT_TOWNS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  CA: { mtl: 'Montréal' },
  DE: { ffm: 'Frankfurt am Main' },
  DK: { kbh: 'København' },
  ES: { bcn: 'Barcelona' },
  FI: { hki: 'Helsinki', tku: 'Turku' },
  GB: { 'ldn': 'London', 'b\'ham': 'Birmingham' },
  MX: { gdl: 'Guadalajara', mty: 'Monterrey' },
  NL: { 'a\'dam': 'Amsterdam', 'r\'dam': 'Rotterdam' },
  PT: { lx: 'Lisboa' },
  SE: { sthlm: 'Stockholm', gbg: 'Göteborg' },
  US: { okc: 'Oklahoma City', slc: 'Salt Lake City' },
}

/** Least letters of a short name in a query of no country: `lx` is a number in Rome. */
const MIN_ANYWHERE = 3

interface ShortTown { country: string, words: readonly string[], typed: string, town: string }

const TOWNS: readonly ShortTown[] = Object.entries(SHORT_TOWNS).flatMap(([country, towns]) =>
  Object.entries(towns).map(([typed, town]) => ({ country, typed, words: foldText(typed).split(' '), town: foldText(town) })))

/** The query with such a name written out, where it is all of it or stands behind a street. Undefined when it has none. */
export function withTownInFull(query: TokenizedQuery, countries?: readonly string[]): PlainRegion | undefined {
  const { tokens, raw } = query
  const written = raw.toLowerCase().replaceAll('’', '\'')
  for (const { country, words, typed, town } of TOWNS) {
    if (countries?.length ? !countries.includes(country) : typed.length < MIN_ANYWHERE)
      continue
    const at = tokens.findLastIndex((_, i) => words.every((word, k) => tokens[i + k]?.text === word))
    // `a dam` is no Amsterdam without its apostrophe.
    if (at < 0 || !written.includes(typed) || (at === 0 && tokens.length > words.length))
      continue
    const last = tokens[at + words.length - 1]!
    const inFull = town.split(' ').map((text, k, all): Token => ({ text, raw: text, shape: 'word', segment: last.segment, index: 0, partial: last.partial && k === all.length - 1 }))
    const replaced = [...tokens.slice(0, at), ...inFull, ...tokens.slice(at + words.length)].map((token, index) => ({ ...token, index }))
    return { query: { ...query, tokens: replaced }, closing: { typed: words.join(' '), read: town } }
  }
  return undefined
}
