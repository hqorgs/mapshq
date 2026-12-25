/**
 * The flat written after the house number, where a country has its own way to
 * write one (#281): Denmark's floor and door (`50, 1. tv`), Finland's stairs
 * and flat (`5 A 12`), Norway's unit number (`5 H0101`). Without it the last
 * number of the line would be taken for the house's.
 */

import type { CountryProfile } from '../CountryProfile'
import type { Token, TokenizedQuery } from './types'

export interface UnitTail {
  query: TokenizedQuery
  /** The unit as the registers write it (`1 tv`, `a 12`, `h0101`). */
  unit?: string
}

/** Ground floor and basements. */
const LOW_FLOOR = /^(?:st|kl|k\d)$/
const SIDE = /^(?:tv|th|mf)$/

/** How many tokens after the house number are its unit, 0 when none. */
type TailReader = (house: Token, rest: readonly Token[]) => number

const READERS: Partial<Record<string, TailReader>> = {
  DK(_house, [floor, door, after]) {
    if (!floor)
      return 0
    const low = LOW_FLOOR.test(floor.text)
    // `50, 1` may be the start of a postcode.
    if (!low && !(/^\d{1,2}$/.test(floor.text) && !floor.partial))
      return 0
    const beside = door?.segment === floor.segment ? door : undefined
    if (beside && (SIDE.test(beside.text) || (!beside.partial && /^(?:\d{1,3}|[a-z]\d{0,3})$/.test(beside.text) && after?.segment !== beside.segment)))
      return 2
    // `St. Heddinge` is a town.
    return low && beside ? 0 : 1
  },
  FI(house, [stairs, flat]) {
    const isFlat = (token: Token | undefined): boolean => token?.segment === house.segment && /^\d{1,3}$/.test(token.text)
    if (/^\d+[a-z]$/.test(house.text))
      return isFlat(stairs) ? 1 : 0
    return stairs?.segment === house.segment && /^[a-z]$/.test(stairs.text) && isFlat(flat) ? 2 : 0
  },
  NO(_house, [unit]) {
    return unit && /^[hluk]\d{4}$/.test(unit.text) ? 1 : 0
  },
}

/** The query without the unit after its house number, and that unit. A query without one is returned as it is. */
export function splitUnitTail(query: TokenizedQuery, profile: CountryProfile): UnitTail {
  const reader = READERS[profile.code]
  if (!reader)
    return { query }
  const { tokens } = query
  for (let i = 1; i < tokens.length; i++) {
    const house = tokens[i]!
    if (!/^\d+[a-z]?$/.test(house.text) || tokens[i - 1]!.shape !== 'word')
      continue
    const length = reader(house, tokens.slice(i + 1))
    if (!length)
      continue
    const unit = tokens.slice(i + 1, i + 1 + length).map(token => token.text).join(' ')
    return { query: { ...query, tokens: tokens.toSpliced(i + 1, length).map((token, index) => ({ ...token, index })) }, unit }
  }
  return { query }
}
