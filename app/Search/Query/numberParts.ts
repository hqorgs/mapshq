/**
 * House numbers with a part of their own (#292): the secondary buildings of
 * Switzerland (`4.1`), the building of a Latvian number (`2 k-1`, korpuss) and
 * the Spanish address without a number (`s/n`, sin número), which Mexico and
 * Portugal (sem número) write as well. The fold takes
 * them apart, and the last part alone would be taken for the house's number:
 * `Enkura iela 2 k-1` answered number 1. In Mexico and Portugal a house may
 * have a block and a lot instead (`Mz 5 Lote 9`, #294), and in Portugal a
 * number with a letter in front (`Casa 9`, `B9`, `C8 P5`, #321).
 *
 * Only countries whose profile says so write them (`CountryProfile.numberParts`):
 * elsewhere `s n` may be South and North, and `k` a street.
 */

import type { CountryProfile } from '../CountryProfile'
import type { Token, TokenizedQuery } from './types'
import { foldText } from '../normalize'
import { isDateNumber } from '../streetNumerals'
import { tokenize } from './tokenize'

/** An address without a number, as registers write it and as the store compares it. */
export const NO_NUMBER = 's-n'

const HOUSE = /^\d+[a-z]?$/
const BUILDING_WORD = /^(?:k|korp|korpuss)$/

const LOT = /^(?:(?:mza?|manz|manzana) ?(\d{1,4}[a-z]?|[a-z]) )?(?:lte?|lote) ?(\d{1,4}[a-z]?|[a-z])$/

/** Portugal's houses on a plot, folded: `casa 9`, `b9`, `c8 p5`. */
const PLOT_HOUSE = /^(?:casa \d{1,3}|[a-h]\d{1,3}(?: [a-z]\d{1,3})?)$/

/** A folded block and lot as they are compared (`mza 5 lt 9` is `mz 5 lote 9`), or the text as it is. */
export function lotForm(folded: string): string {
  const m = LOT.exec(folded)
  return m ? `${m[1] ? `mz ${m[1]} ` : ''}lote ${m[2]}` : folded
}

/** Whether a joined number has no digits in front to sort by: registers hold it as text. */
export function isVerbatimNumber(text: string): boolean {
  return text === NO_NUMBER || LOT.test(text) || PLOT_HOUSE.test(text)
}

/** The folded words a joined number may be typed as: `4 1` for `4.1`, `s n` for `s/n`. */
export function numberWords(number: string): string[][] {
  return (number === NO_NUMBER ? ['s n', 'sn', 'sin numero', 'sem numero'] : [foldText(number)]).map(form => form.split(' '))
}

/** How many tokens from `at` say that the house has no number: `s/n`, `sn`, `sin número` or `sem número`. */
function noNumberAt(tokens: readonly Token[], at: number): { length: number, text: string } | undefined {
  const token = tokens[at]!
  if ((token.text === 'sin' || token.text === 'sem') && tokens[at + 1]?.text === 'numero')
    return { length: 2, text: NO_NUMBER }
  return token.text === 'sn' ? { length: 1, text: NO_NUMBER } : token.piece?.startsWith('s') ? { length: 2, text: NO_NUMBER } : undefined
}

/** How many tokens from `at` are one house number, and that number; undefined when they are not. */
function numberAt(tokens: readonly Token[], at: number, profile: CountryProfile): { length: number, text: string } | undefined {
  const token = tokens[at]!
  // A street comes first in all these countries.
  if (at === 0)
    return undefined
  switch (profile.numberParts) {
    case 'point':
      return token.piece && /^\d/.test(token.piece) ? { length: 2, text: token.piece } : undefined
    case 'none':
      return noNumberAt(tokens, at)
    case 'lot':
      for (let length = Math.min(4, tokens.length - at); length > 0; length--) {
        const text = tokens.slice(at, at + length).map(next => next.text).join(' ')
        if (LOT.test(text))
          return { length, text: lotForm(text) }
      }
      // `SN, MZ 5 LOTE 9` is that lot.
      if (!tokens.slice(at + 1).some((_, i) => LOT.test(tokens.slice(at + 1 + i, at + 3 + i).map(next => next.text).join(' ')))) {
        const none = noNumberAt(tokens, at)
        if (none)
          return none
      }
      // Behind a number it is a part of that house (`unitTail.ts`), and before one a part of the street's name.
      if (profile.code !== 'PT' || tokens.slice(0, at).some(before => /^\d/.test(before.text)))
        return undefined
      // `Rua C8` and `Rua da Casa 9` have no other name.
      if (!tokens.slice(0, at).some(before => before.text.length > 1 && !profile.streetTypes.has(before.text) && !profile.openingTypes.has(before.text) && !/^d[aeo]s?$/.test(before.text)))
        return undefined
      for (const length of [2, 1]) {
        const taken = tokens.slice(at, at + length)
        const text = taken.map(next => next.text).join(' ')
        const after = tokens[at + length]
        if (taken.length === length && taken.every(next => next.segment === token.segment) && PLOT_HOUSE.test(text) && !(after?.segment === token.segment && /^\d{1,3}$/.test(after.text)))
          return { length, text }
      }
      return undefined
    case 'building': {
      const glued = /^(\d+[a-z]?)k-(\d{1,3})$/.exec(token.text)
      if (glued)
        return { length: 1, text: `${glued[1]} k-${glued[2]}` }
      const [building, number] = tokens.slice(at + 1, at + 3).filter(next => next.segment === token.segment)
      if (!building || !HOUSE.test(token.text))
        return undefined
      const short = /^k(\d{1,3})$/.exec(building.text)
      if (short)
        return { length: 2, text: `${token.text} k-${short[1]}` }
      return BUILDING_WORD.test(building.text) && number && /^\d{1,3}$/.test(number.text) ? { length: 3, text: `${token.text} k-${number.text}` } : undefined
    }
    default:
      return undefined
  }
}

/**
 * Where the number that belongs to the street's name is, after the type it
 * opens with (`calle 60`), in a country that numbers its streets, or -1 (#298).
 */
export function streetsOwnNumber(tokens: ReadonlyArray<Pick<Token, 'text' | 'segment'>>, from: number, profile: CountryProfile): number {
  const type = tokens[from]
  const number = tokens[from + 1]
  return profile.numberedStreets && type && number && number.segment === type.segment && /^\d/.test(number.text)
    && (profile.streetTypes.has(type.text) || profile.openingTypes.has(type.text))
    ? from + 1
    : -1
}

/**
 * The query without the `#` that opens a house number (`Avenida Juárez #20`,
 * #298), where the number follows the street. After a house number it opens a
 * flat, and stays.
 */
export function dropNumberSign(query: TokenizedQuery, profile: CountryProfile): TokenizedQuery {
  const { tokens } = query
  const at = profile.numberPosition === 'last' ? tokens.findIndex(token => token.shape === 'sign') : -1
  if (at < 1 || !/^\d/.test(tokens[at + 1]?.text ?? ''))
    return query
  const texts = tokens.slice(0, at).map(token => token.text)
  const own = streetsOwnNumber(tokens, 0, profile)
  if (texts.some((text, i) => /^\d/.test(text) && i !== own && !isDateNumber(texts, i, profile)))
    return query
  return { ...query, tokens: tokens.toSpliced(at, 1).map((token, index) => ({ ...token, index })) }
}

/** Such a number in a line as typed (`Enkura iela 2 k-1`), or undefined. */
export function numberPartsIn(line: string, profile: CountryProfile): string | undefined {
  const query = tokenize(line)
  const joined = joinNumberParts(query, profile)
  return joined === query ? undefined : joined.tokens.find((token, i) => token.text !== query.tokens[i]!.text)?.text
}

/** The query with such a number as one token. Any other query is returned as it is. */
export function joinNumberParts(query: TokenizedQuery, profile: CountryProfile): TokenizedQuery {
  if (!profile.numberParts)
    return query
  const { tokens } = query
  for (let i = 1; i < tokens.length; i++) {
    const number = numberAt(tokens, i, profile)
    if (!number)
      continue
    const taken = tokens.slice(i, i + number.length)
    const { piece: _piece, ...first } = taken[0]!
    const joined: Token = { ...first, text: number.text, raw: taken.map(token => token.raw).join(' '), shape: 'compound', partial: taken.at(-1)!.partial }
    return { ...query, tokens: tokens.toSpliced(i, number.length, joined).map((token, index) => ({ ...token, index })) }
  }
  return query
}
