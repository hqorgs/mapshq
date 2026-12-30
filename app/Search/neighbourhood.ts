/**
 * The neighbourhood of an address that its street's entry lacks. A Mexican
 * address names the colonia between the house number and the town (`Durango
 * 200, Roma Norte, 06700 Cuauhtémoc, CDMX`), and the register has streets by
 * their municipality only (#434).
 */

import type { StreetDocument } from './StreetIndex'
import { editDistance } from './MemoryStreetIndex'
import { MIN_TYPO_LETTERS } from './StreetIndex'

/** A word a query is searched by, as it stands behind the house number. */
export interface WordBehindNumber {
  word: string
  /** The part between commas it is in. */
  segment: number
  kind: 'word' | 'postcode' | 'region'
}

/** A query without its first words behind the house number. */
export interface WithoutNeighbourhood {
  text: string
  /** How many words it leaves out. */
  left: number
  /** The words of its street, and those that say where. */
  street: readonly string[]
  place: readonly string[]
}

/** Most words of a neighbourhood's name that are left out: `Lomas de Chapultepec II Sección`. */
const MAX_NAME_WORDS = 5

/**
 * The query with the words behind its number left out that may be a
 * neighbourhood, the fewest first. They end at a comma, at the postcode or at
 * the region; without any of these every split is one, as nothing says where
 * `condesa ciudad guzman` ends the one name and starts the other. At least a
 * town, a region or a postcode stays.
 */
export function withoutNeighbourhood(street: readonly string[], behind: readonly WordBehindNumber[]): WithoutNeighbourhood[] {
  if (!street.length || behind.length < 2)
    return []
  const fixed = behind.findIndex(({ kind }) => kind !== 'word')
  const most = Math.min(MAX_NAME_WORDS, fixed < 0 ? behind.length - 1 : fixed)
  const splits = Array.from({ length: most }, (_, i) => i + 1)
  const commas = splits.filter(at => behind[at]!.segment !== behind[at - 1]!.segment)
  const ends = commas.length ? commas : behind[fixed]?.kind === 'postcode' && fixed < behind.length - 1 ? splits.filter(at => at === fixed) : splits
  const without = (left: number, rest: readonly WordBehindNumber[]): WithoutNeighbourhood => {
    const place = rest.flatMap(({ word }) => word.split(' '))
    return { text: [...street, ...place].join(' '), left, street, place }
  }
  const last = ends.at(-1)
  const rest = last === undefined ? [] : behind.slice(last)
  const noPostcode = rest.filter(({ kind }) => kind !== 'postcode')
  return [
    ...ends.map(at => without(at, behind.slice(at))),
    // A register without the postcode typed, where the town says enough.
    ...(noPostcode.length && noPostcode.length < rest.length ? [without(last! + 1, noPostcode)] : []),
  ]
}

function matchesWord(word: string, list: readonly string[], allowPrefix: boolean): boolean {
  if (list.includes(word))
    return true
  if (allowPrefix && list.some(other => other.startsWith(word)))
    return true
  return word.length >= MIN_TYPO_LETTERS && !/\d/.test(word) && list.some(other => editDistance(word, other, 1) === 1)
}

/** Whether a street found that way is the one typed, in the place typed: `durango 200 roma cuauhtemoc` is no Calle Cuauhtémoc in Durango. */
export function fitsNeighbourhood({ name, name_alt, locality, region, postcodes }: Pick<StreetDocument, 'name' | 'name_alt' | 'locality' | 'region' | 'postcodes'>, { street, place }: WithoutNeighbourhood, prefix: boolean): boolean {
  const names = [name, ...(name_alt ?? [])].map(text => text.split(' '))
  const places = [...[...locality, ...(region ?? [])].flatMap(text => text.split(' ')), ...(postcodes ?? [])]
  return names.some(words => street.every(word => matchesWord(word, words, false)))
    && place.every((word, i) => matchesWord(word, places, prefix && i === place.length - 1))
}
