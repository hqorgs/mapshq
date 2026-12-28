/**
 * The other spellings of a numbered street's name (#239).
 *
 * New York City's address register writes `5 Avenue` and `West 34 Street`;
 * most others write `5th Avenue`, a few `Fifth Avenue`, and people type any of
 * the three. A numbered street is therefore indexed under all of them, so no
 * query has to be rewritten and a street that really is called one of them is
 * still found by its own name first. It is shown as people write it, `5th
 * Avenue`, where the register writes every number bare (#372).
 */

import type { CountryProfile } from './CountryProfile'
import { NORTH_AMERICAN_DIRECTIONALS } from './profiles/languages'

/** `first` to `twentieth`: past that, people write the number. */
const WORDS = [
  'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth',
] as const

const DIRECTIONS: ReadonlySet<string> = new Set(Object.entries(NORTH_AMERICAN_DIRECTIONALS).flat())

/** New York's grids with a name of their own: `Beach 116 Street`, `Bay 8 Street`, `Brighton 5 Street`. */
const GRIDS: ReadonlySet<string> = new Set(['bay', 'beach', 'brighton', 'paerdegat', 'plumb'])

/** Where the number of a numbered street stands in `words`: after compass words and at most one grid's name. */
function numberAt(words: readonly string[]): number {
  const at = words.findIndex(word => !DIRECTIONS.has(word))
  return at >= 0 && GRIDS.has(words[at]!) && /^\d/.test(words[at + 1] ?? '') ? at + 1 : at
}

/** `5th`, `22nd`, `111th`. */
export function ordinalOf(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13
  return `${n}${teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`
}

/** Whether a folded word is an ordinal as English writes it: `5th` and `22nd`, not `22th`. It counts a street, never a house. */
export function isOrdinal(word: string, profile: CountryProfile): boolean {
  const n = /^([1-9]\d{0,2})(?:st|nd|rd|th)$/.exec(word)?.[1]
  return !!n && word === ordinalOf(Number(n)) && profile.languages.includes('en')
}

/** The number a folded word names as a street's number: `5`, `5th` and `fifth` are all 5. */
function numberOf(word: string): number | null {
  const spelled = WORDS.indexOf(word as (typeof WORDS)[number])
  if (spelled >= 0)
    return spelled + 1
  const n = Number(/^([1-9]\d{0,2})(?:st|nd|rd|th)?$/.exec(word)?.[1])
  // `5rd` is no way to write 5: leave a name like that alone.
  return n && (word === String(n) || word === ordinalOf(n)) ? n : null
}

/**
 * The other spellings of a folded street name whose number stands where a
 * name would: right before the street type, with at most compass words or a
 * grid's name before it (`5 ave`, `west 34 street`, `beach 116 street`). `highway 5`, `county road 12` and `5 mile
 * road` are numbered another way and have none.
 */
export function numberedForms(name: string, profile: CountryProfile): string[] {
  if (!profile.languages.includes('en'))
    return []
  const words = name.split(' ')
  const at = numberAt(words)
  const n = at < 0 ? null : numberOf(words[at]!)
  if (n === null || !words[at + 1] || !profile.streetTypes.has(words[at + 1]!))
    return []
  return [String(n), ordinalOf(n), ...WORDS.slice(n - 1, n)]
    .filter(spelling => spelling !== words[at])
    .map(spelling => words.with(at, spelling).join(' '))
}

/**
 * One spelling for all of a numbered street's: `5th ave`, `fifth ave` and `5
 * ave` are each `5 ave`. For comparing names from two sources that number
 * streets differently, never for display. Any other name is returned as it is.
 */
export function numberedKey(name: string, profile: CountryProfile): string {
  return numberedForms(name, profile).find(form => form.split(' ').some(word => /^\d+$/.test(word))) ?? name
}

/**
 * A street's name as people write its number: New York's register writes
 * `5 Avenue` and `West 34 Street` for 5th Avenue and West 34th Street. Nowhere
 * else in the US do registers write numbers bare throughout, and there such a
 * name can be the real one: Colorado has a `24 Road`.
 */
export function writtenNumber(street: string, country: string, region: string | null | undefined, profile: CountryProfile | undefined): string {
  if (country !== 'US' || region !== 'NY' || !profile)
    return street
  const words = street.split(' ')
  const folded = words.map(word => word.toLowerCase())
  const at = numberAt(folded)
  const n = Number(/^[1-9]\d{0,2}$/.exec(folded[at] ?? '')?.[0])
  return n && profile.streetTypes.has(folded[at + 1] ?? '') ? words.with(at, ordinalOf(n)).join(' ') : street
}
