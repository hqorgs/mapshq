/**
 * The flat written after the house number, where a country has its own way to
 * write one (#281): Denmark's floor and door (`50, 1. tv`), Spain's (`20, 3º B`,
 * Catalan `400 2n 1a`), Finland's stairs and flat (`5 A 12`), Norway's unit
 * number (`5 H0101`). Without it the last
 * number of the line would be taken for the house's.
 */

import type { CountryProfile } from '../CountryProfile'
import type { Token, TokenizedQuery } from './types'

export interface UnitTail {
  query: TokenizedQuery
  /** The unit folded, as the registers' are compared (`1 tv`, `a 12`), and as it was typed (`1. tv`, `A 12`). */
  unit?: { value: string, typed: string }
}

/** Ground floor and basements. */
const LOW_FLOOR = /^(?:st|kl|k\d)$/
const SIDE = /^(?:tv|th|mf)$/

/** A Spanish or Catalan ordinal (`3º`, `2n`, `1r`), or a floor with a name of its own. */
const SPANISH_FLOOR = /^(?:\d{1,2}(?:o|a|n|r|t|er)|bajo|bjs?|baixos|atico|atic|entlo|entresuelo|pral|principal)$/
const SPANISH_SIDE = /^(?:izqd?a?|izquierda|dcha?|derecha|esq|dta|ctro|centro)$/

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
  // The postal union's sheet for Spain: `Calle Huertas 18, 4º, C`, `Plaza de las Descalzas 27, Esc 2, 3º, C`.
  ES(house, rest) {
    const stairs = rest[1] && /^(?:esc|escalera)$/.test(rest[0]!.text) && rest[1].segment === rest[0]!.segment && /^(?:\d{1,2}|[a-z]|izqd?a?|dcha?)$/.test(rest[1].text) ? 2 : 0
    const [floor, door, after] = rest.slice(stairs)
    if (!floor || floor.partial)
      return 0
    // The door may stand between commas of its own.
    const alone = door?.segment !== after?.segment && door?.segment === floor.segment + 1
    const beside = door && (door.segment === floor.segment || alone) && !door.partial ? door : undefined
    const side = !!beside && SPANISH_SIDE.test(beside.text)
    // A bare number needs the comma or the side: the 3 of `20, 3` and of `20 3 izq`.
    if (!SPANISH_FLOOR.test(floor.text) && !(/^\d{1,2}$/.test(floor.text) && (side || floor.segment !== house.segment)))
      return 0
    return stairs + (side || (beside && /^(?:[a-z]|\d{1,2}[ao]?)$/.test(beside.text)) ? 2 : 1)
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
    const taken = tokens.slice(i + 1, i + 1 + length)
    const unit = { value: taken.map(token => token.text).join(' '), typed: taken.map(token => token.raw).join(' ') }
    return { query: { ...query, tokens: tokens.toSpliced(i + 1, length).map((token, index) => ({ ...token, index })) }, unit }
  }
  return { query }
}
