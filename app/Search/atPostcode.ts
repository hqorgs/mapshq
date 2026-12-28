/**
 * A street found by all of its name and the postcode typed, where only the
 * town is another than the register's (#339): people in Šiauliai have
 * `78148 Šiaulių m.` in the register, those of Helmsange write Walferdange,
 * and Valby is København to many.
 */

import type { BigTowns } from './BigTowns'
import type { Hypothesis } from './Query/hypotheses'
import type { StreetHit } from './StreetIndex'
import { withoutOpeningType } from './CountryProfile'
import { profileFor } from './profiles'
import { haversineMeters } from './StreetIndex'

/** Farther than this from a large town, a street is not in what people call by its name. */
const MAX_TOWN_METERS = 50_000

/** The words of `text` that are no part of the street, its town, its region or its postcode; undefined when its name was not typed in full. */
function wordsLeft(words: readonly string[], { document }: StreetHit, postcode: string, prefix: boolean): { left: number[], name: number[] } | undefined {
  // `svete ane` is all of Ulica svete Ane: a query is searched without its `ulica`.
  const profile = profileFor(document.country)
  const names = [document.name, ...(document.name_alt ?? [])].map(name => (profile && withoutOpeningType(name, profile)) ?? name).map(name => name.split(' ').map(word => words.indexOf(word)))
  const name = names.filter(at => at.every(i => i >= 0)).sort((a, b) => b.length - a.length)[0]
  if (!name)
    return undefined
  const places = new Set([...document.locality, ...(document.region ?? [])].flatMap(place => place.split(' ')))
  const typed = (word: string, i: number): boolean => places.has(word) || (prefix && i === words.length - 1 && [...places].some(place => place.startsWith(word)))
  return { name, left: words.flatMap((word, i) => name.includes(i) || word === postcode || typed(word, i) ? [] : [i]) }
}

/**
 * Whether a hit is the street typed, at the postcode typed, and the words it
 * lacks can only be the town: they stand together, apart from the street's
 * name (`rue de la gare prolongee 7228` lacks one of the street's). A large
 * town far away says that the postcode is the mistake.
 */
export function isAtPostcode(hit: StreetHit, reading: Hypothesis, prefix: boolean, towns?: BigTowns): boolean {
  return atPostcode(hit, reading, prefix, towns) !== undefined
}

/**
 * Whether the town typed beside a street that is at the postcode typed may
 * have the street too: a small one, called by its name. Castello d'Argile
 * has a Via Guglielmo Marconi whose postcode the register lacks, and
 * Valsamoggia has another at that postcode. A large town is written for those
 * around it, and there the postcode tells more (`2500 københavn` is Valby).
 */
export function isBesideSmallTown(hit: StreetHit, reading: Hypothesis, prefix: boolean, towns?: BigTowns): boolean {
  const found = atPostcode(hit, reading, prefix, towns)
  return !!found && found.town !== '' && !found.isLarge
}

/** Whether a hit found without the postcode is near one at the postcode: the same town, and not one of its name elsewhere. */
export function isAround(hit: StreetHit, others: readonly StreetHit[]): boolean {
  return others.some(other => other.document.country === hit.document.country && haversineMeters(other.document.location, hit.document.location) <= MAX_TOWN_METERS)
}

/** The town typed that a street at the postcode typed is not in, empty where it is, and whether that is a large one. Undefined for any other hit. */
function atPostcode(hit: StreetHit, reading: Hypothesis, prefix: boolean, towns?: BigTowns): { town: string, isLarge: boolean } | undefined {
  const { document } = hit
  const postcode = reading.postcodeWord
  if (!postcode || document.kind !== 'street' || !document.postcodes?.includes(postcode))
    return undefined
  const words = reading.search.text.split(' ')
  const found = wordsLeft(words, hit, postcode, prefix)
  if (!found)
    return undefined
  const { left, name } = found
  if (!left.length)
    return { town: '', isLarge: false }
  const at = words.indexOf(postcode)
  const [first, last] = [left[0]!, left.at(-1)!]
  const together = last - first === left.length - 1
  // After the postcode, or before one that ends the line, as in `main st springfield 62701`.
  const apart = first > at ? name.every(i => i < at) : at === words.length - 1 && first > Math.max(...name)
  if (!together || !apart)
    return undefined
  const town = left.map(i => words[i]).join(' ')
  const whole = !prefix || last < words.length - 1
  const large = (towns?.startingWith(town, [document.country]) ?? []).filter(({ name, name_alt }) => !whole || name === town || !!name_alt?.includes(town))
  return !large.length || large.some(({ location }) => haversineMeters(location, document.location) <= MAX_TOWN_METERS) ? { town, isLarge: large.length > 0 } : undefined
}
