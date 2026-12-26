/**
 * Words people type that the register's name of the street may lack (#360):
 * the direction in `4717 state highway 35 s palacios`, and the first of two
 * family names in `trg nikole subica zrinskog`. Each is left out only when no
 * street has every word, and only a street that then fits exactly is one.
 */

import type { StreetDocument } from './StreetIndex'
import { isGivenName } from './givenNames'
import { profileFor } from './profiles'
import { linkWordsOf, NORTH_AMERICAN_DIRECTIONALS } from './profiles/languages'

const DIRECTIONS: ReadonlySet<string> = new Set(Object.values(NORTH_AMERICAN_DIRECTIONALS))

/** Countries whose streets are told apart by a direction, which registers and people leave out. */
const WITH_DIRECTIONS: ReadonlySet<string> = new Set(['US', 'CA'])

/** Letters of a family name, at least: a shorter word is a link or an initial. */
const MIN_FAMILY_NAME = 4

export interface SpareWord {
  /** The query's text without the word. */
  text: string
  /** Whether a street found with `text` is the one meant. */
  fits: (street: Pick<StreetDocument, 'name' | 'name_alt'>) => boolean
}

const namesOf = ({ name, name_alt }: Pick<StreetDocument, 'name' | 'name_alt'>): string[][] => [name, ...(name_alt ?? [])].map(text => text.split(' '))

export function spareWords(text: string, country: string): SpareWord[] {
  const profile = profileFor(country)
  const words = text.split(' ')
  if (!profile)
    return []
  const without = (i: number): string => words.filter((_, at) => at !== i).join(' ')
  const directions = WITH_DIRECTIONS.has(country) ? words.flatMap((word, i) => DIRECTIONS.has(word) ? [i] : []) : []
  // `n main st e` has two, and says more than a register that has none.
  if (directions.length === 1 && words.length > 2)
    return [{ text: without(directions[0]!), fits: street => namesOf(street).some(name => !name.some(word => DIRECTIONS.has(word))) }]
  const links = linkWordsOf(profile.languages)
  const isFamilyName = (word: string | undefined): word is string => !!word && word.length >= MIN_FAMILY_NAME && /^\p{L}+$/u.test(word) && !links.has(word) && !profile.streetTypes.has(word)
  const first = words.findIndex((word, i) => isGivenName(word, profile.languages) && isFamilyName(words[i + 1]) && isFamilyName(words[i + 2]))
  if (first < 0 || WITH_DIRECTIONS.has(country))
    return []
  // The word kept is the family name in the street, not the town: Via Giuseppe Verdi in Milan is not `via giuseppe garibaldi milano`.
  return [{ text: without(first + 1), fits: street => namesOf(street).some(name => name.some((word, i) => word === words[first] && name[i + 1] === words[first + 2])) }]
}
