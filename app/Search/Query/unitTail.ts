/**
 * The flat written after the house number, where a country has its own way to
 * write one (#281): Denmark's floor and door (`50, 1. tv`), Spain's (`20, 3º B`,
 * Catalan `400 2n 1a`), a house on the plot in German (`18 Haus A`, `5 Hinterhaus`), Portugal's (`36, 1º Dto`), Finland's stairs and flat (`5 A 12`), Norway's unit
 * number (`5 H0101`). Without it the last
 * number of the line would be taken for the house's.
 */

import type { CountryProfile } from '../CountryProfile'
import type { Token, TokenizedQuery } from './types'
import { flatForm } from '../portugueseFlats'

export interface UnitTail {
  query: TokenizedQuery
  /** The unit folded, as the registers' are compared (`1 tv`, `a 12`), and as it was typed (`1. tv`, `A 12`). */
  unit?: { value: string, typed: string, designator?: string, floor?: true }
}

/** Ground floor and basements. */
const LOW_FLOOR = /^(?:st|kl|k\d)$/
const SIDE = /^(?:tv|th|mf)$/

/** A Spanish or Catalan ordinal (`3º`, `2n`, `1r`), or a floor with a name of its own. */
const SPANISH_FLOOR = /^(?:\d{1,2}(?:o|a|n|r|t|er)|bajo|bjs?|baixos|atico|atic|entlo|entresuelo|pral|principal)$/
const SPANISH_SIDE = /^(?:izqd?a?|izquierda|dcha?|derecha|esq|dta|ctro|centro)$/

/** A Portuguese floor and side, written together or apart: `1º Dto`, `R/C`, `2º Frente`, `3ºD`, `2 Esq` (#351). */
const PORTUGUESE_SIDE = 'dto|dt|drt|dir|direito|esq|esqo|esquerdo|ft|fte|frt|frente|tras|traseiras|centro'
const PORTUGUESE_FLOOR = new RegExp(`^(?:(?:\\d{1,2}o|rc|cv|cave)(?:${PORTUGUESE_SIDE}|andar|[a-h])?|\\d{1,2}(?:${PORTUGUESE_SIDE}|andar))$`)
const PORTUGUESE_END = /^(?:ft|fte|frt|frente|tras|traseiras)$/
/** A house, block or entrance of a plot: `12 casa 3`, `5 bloco 2`, `9 c09` (#321). */
const PORTUGUESE_PART = /^(?:casa|bloco|bl|entrada|ent|edificio|ed|loja|lj|hab|fracao)$/
/** What names such a part: a number, a letter (`Loja A`) or a side (`Lj Esq`, #411). */
const PORTUGUESE_PART_NAME = new RegExp(`^(?:\\d{1,3}[a-z]?|[a-z]|${PORTUGUESE_SIDE})$`)
const PORTUGUESE_LINK = /^(?:de|do|da|dos|das)$/

/** Stands after the flat's number and is no part of it. */
const LATVIAN_FLAT = /^(?:dz|dzivoklis|kab|kabinets)$/

/** One of the houses or entrances of a German plot, with its letter or number: `18 (Haus A)`, `5 Aufgang 2`. */
const GERMAN_PART = /^(?:haus|hs|gebaude|geb|aufgang|eingang)$/
const GERMAN_PART_NAME = /^(?:\d{1,3}[a-z]?|[a-z]|[ivx]{1,4})$/
/** Those that are called by where they stand. */
const GERMAN_HOUSE = /^(?:hinterhaus|vorderhaus|gartenhaus|seitenflugel|quergebaude|hinterhof)$/

/** How many tokens after the house number are its unit, 0 when none. */
type TailReader = (house: Token, rest: readonly Token[]) => number

/** How many tokens are a Portuguese floor and side. */
function portugueseFlat(rest: readonly Token[]): number {
  const [floor, side, after] = rest
  if (!floor)
    return 0
  // `3 ESQ FT`, `3º Esq Frente`: the side, and which end of the house.
  if (side && after && side.segment === after.segment && PORTUGUESE_END.test(after.text) && PORTUGUESE_FLOOR.test(floor.text + side.text))
    return 3
  // The side may have a comma before it, and is typed out: the `e` of `1º e` may begin Évora.
  if (side && side.segment <= floor.segment + 1 && !(side.partial && side.text.length < 3) && PORTUGUESE_FLOOR.test(floor.text + side.text) && !(side.segment !== floor.segment && after?.segment === side.segment))
    return 2
  // `36 1º de Maio` is a street.
  const goesOn = side?.segment === floor.segment && PORTUGUESE_LINK.test(side.text)
  return PORTUGUESE_FLOOR.test(floor.text) && !goesOn ? 1 : 0
}

/** How many tokens name a part of a German plot, up to the end of their part of the address or a postcode. */
function germanPart(house: Token, [part, name, after]: readonly Token[]): number {
  if (!part || part.segment > house.segment + 1 || part.partial)
    return 0
  const ends = (last: Token, next: Token | undefined): boolean => next?.segment !== last.segment || /^\d{4,5}$/.test(next.text) || last.segment === house.segment
  if (GERMAN_HOUSE.test(part.text))
    return ends(part, name) ? 1 : 0
  return GERMAN_PART.test(part.text) && name?.segment === part.segment && GERMAN_PART_NAME.test(name.text) && ends(name, after) ? 2 : 0
}

const READERS: Partial<Record<string, TailReader>> = {
  DE: germanPart,
  AT: germanPart,
  CH: germanPart,
  LI: germanPart,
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
  PT(house, rest) {
    const [word, number] = rest
    const part = word?.segment === house.segment && /^[a-h]\d{1,3}$/.test(word.text)
      ? 1
      : word && number?.segment === word.segment && PORTUGUESE_PART.test(word.text) && PORTUGUESE_PART_NAME.test(number.text) && (/^\d/.test(number.text) || !number.partial) ? 2 : 0
    return part + portugueseFlat(rest.slice(part))
  },
  // The flat after a building: `2 k-1-5`, `2 k-1 - 5` (#292). Or before the word for one: `4, 222. kab.`.
  LV(house, [flat, word]) {
    if (word && flat?.segment === word.segment && /^\d{1,3}[a-z]?$/.test(flat.text) && LATVIAN_FLAT.test(word.text))
      return 2
    return house.text.includes(' k-') && flat?.segment === house.segment && /^\d{1,3}[a-z]?$/.test(flat.text) ? 1 : 0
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

/** Whether a token can be the house number its flat follows. */
function isHouse(tokens: readonly Token[], at: number): boolean {
  return at > 0 && /^\d+[a-z]?(?: k-\d+)?$/.test(tokens[at]!.text) && tokens[at - 1]!.shape === 'word'
}

/**
 * The country whose flats are written like the one in the query, where no
 * other country writes one so: `50, 1. tv`, `20, 3º B`, `400 2n 1a`, `5 H0101`.
 */
export function countryOfUnit(query: TokenizedQuery): string | undefined {
  const { tokens } = query
  for (let i = 1; i < tokens.length - 1; i++) {
    if (!isHouse(tokens, i))
      continue
    const [first, second, third] = tokens.slice(i + 1, i + 4)
    if (/^h0\d0\d$/.test(first!.text))
      return 'NO'
    // `350 5 th ave` is a street of New York: a door ends its part of the line or has a postcode after it.
    const closed = third?.segment !== second?.segment || /^\d{4}$/.test(third?.text ?? '')
    if (second?.segment === first!.segment && SIDE.test(second.text) && closed && (LOW_FLOOR.test(first!.text) || /^\d{1,2}$/.test(first!.text)))
      return 'DK'
    if (/^\d{1,2}[ºª]$/.test(first!.raw) && second?.segment === first!.segment && /^(?:dto|dt|fte|frente)$/.test(second.text))
      return 'PT'
    if (/^\d{1,2}[ºª]$/.test(first!.raw) || (/^\d(?:n|r|t|er|a)$/.test(first!.text) && /^\d{1,2}a$/.test(second?.text ?? '')))
      return 'ES'
  }
  return undefined
}

/** Houses a run at the start of a line spans at most: `12-14 rue Principale`. */
const MAX_RUN = 20

/**
 * The query without the flat in front of its house number, as Canada Post has
 * it (#342): `314-41105 Tantalus Road` is flat 314 of 41105. A little higher
 * second number is a run of houses, and in Queens `37-12` is one house.
 */
export function splitUnitAhead(query: TokenizedQuery, profile: CountryProfile): UnitTail {
  const [first, street] = query.tokens
  const parts = profile.code === 'CA' && street ? /^(\d{1,5})-(\d{1,5})$/.exec(first!.text) : null
  if (!parts || (Number(parts[2]) > Number(parts[1]) && Number(parts[2]) - Number(parts[1]) <= MAX_RUN))
    return { query }
  const [, flat, house] = parts as unknown as [string, string, string]
  return {
    query: { ...query, tokens: [{ ...first!, text: house, raw: house, shape: 'number' }, ...query.tokens.slice(1)] },
    unit: { value: flat, typed: flat },
  }
}

/** The query without the unit after its house number, and that unit. A query without one is returned as it is. */
export function splitUnitTail(query: TokenizedQuery, profile: CountryProfile): UnitTail {
  const reader = READERS[profile.code]
  if (!reader)
    return { query }
  const { tokens } = query
  for (let i = 1; i < tokens.length; i++) {
    const length = isHouse(tokens, i) || (profile.code === 'PT' && /^\d{1,4}-\d{1,4}$/.test(tokens[i]!.text) && tokens[i - 1]!.shape === 'word') ? reader(tokens[i]!, tokens.slice(i + 1)) : 0
    if (!length)
      continue
    const taken = tokens.slice(i + 1, i + 1 + length).filter(token => profile.code !== 'LV' || !LATVIAN_FLAT.test(token.text))
    const value = taken.map(token => token.text).join(' ')
    const unit = { value: profile.code === 'PT' ? flatForm(value) : value, typed: taken.map(token => token.raw).join(' ') }
    // The `l` of `36 1º l` begins the town, now that it is next to the number.
    const left = tokens.toSpliced(i + 1, length).map((token, index) => ({ ...token, index, ...(index === i + 1 && token.shape === 'word' ? { opensName: true } : {}) }))
    return { query: { ...query, tokens: left }, unit }
  }
  return { query }
}
