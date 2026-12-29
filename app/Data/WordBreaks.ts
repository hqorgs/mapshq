/**
 * One street written with and without an apostrophe or a space (#456):
 * `St Assam's Park` and `St Assams Park`, the register's `Willowcrest Dr` and
 * the Census map's `Willow Crest Drive`. Folded, they are different names, and
 * the street would be there twice, each time with a part of its houses.
 *
 * Two names of a town are one street when their letters are the same. A letter
 * that stands alone still counts, as does every number: `Lake S Drive` is no
 * `Lakes Drive`, and `Road 1 23` no `Road 12 3`. Streets of one name that lie
 * far apart get ids of their own at clustering, so nothing here asks where they are.
 */

import type { CountryProfile } from '../Search/CountryProfile'
import { canonicalStreet } from '../Search/CountryProfile'
import { foldText } from '../Search/normalize'

const APOSTROPHE = /(\p{L})['’‘`´ʼ](?=\p{L})/gu
/** An article or name's beginning that lost its apostrophe on the way: `l eglise`, `d azeglio`, `o brien`. */
const ELIDED = /^[ldo]$/
/** Shorter names say too little: `Al Ey`. */
const MIN_LETTERS = 6

/** What two spellings of one street share: its canonical name without the breaks between words. */
export function unbrokenName(street: string, profile: CountryProfile): string {
  const isWord = (word: string | undefined): boolean => word !== undefined && /^\p{L}{2,}$/u.test(word)
  const words: string[] = []
  for (const word of canonicalStreet(street.replace(APOSTROPHE, '$1'), profile).name.split(' ')) {
    if (isWord(word) && ELIDED.test(words.at(-1) ?? ''))
      words.push(words.pop()! + word)
    else
      words.push(word)
  }
  return words.reduce((name, word, i) => `${name}${isWord(word) && isWord(words[i - 1]) ? '' : ' '}${word}`)
}

export interface TownName {
  /** As a source writes it. */
  street: string
  /** The folded name that keys it so far. */
  name: string
  addresses: number
  sources: readonly string[]
}

/**
 * The name each of a town's names goes by, for those that go by another's: that
 * of the largest source (`order`, largest first), or the one with the most addresses.
 */
export function joinWordBreaks(names: readonly TownName[], order: readonly string[], profile: CountryProfile | undefined): Map<string, string> {
  const joined = new Map<string, string>()
  if (!profile)
    return joined
  const known = new Map<string, { street: string, addresses: number, rank: number }>()
  for (const { street, name, addresses, sources } of names) {
    if (!name)
      continue
    const rank = Math.min(...sources.map(source => order.indexOf(source)).map(at => at < 0 ? order.length : at))
    const entry = known.get(name)
    // Written `Rain's` by one source and `Rain S` by another, the apostrophe tells what the `s` is.
    const own = foldText(street) === name && (!entry || foldText(entry.street) !== name || (street.search(APOSTROPHE) >= 0 && entry.street.search(APOSTROPHE) < 0))
    known.set(name, { street: own || !entry ? street : entry.street, addresses: addresses + (entry?.addresses ?? 0), rank: Math.min(rank, entry?.rank ?? rank) })
  }
  for (const [unbroken, group] of Map.groupBy(known, ([, { street }]) => unbrokenName(street, profile))) {
    if (group.length < 2 || unbroken.replaceAll(' ', '').length < MIN_LETTERS)
      continue
    // `Royal Oak PL` and `Royal Oak PLAZA`: a source tells them apart by more than a break (`joinSpellings`).
    const canonical = new Set(group.map(([, { street }]) => canonicalStreet(street, profile).name))
    if (canonical.size < group.length)
      continue
    const [leader, ...others] = group.sort(([a, x], [b, y]) => x.rank - y.rank || y.addresses - x.addresses || (a < b ? -1 : 1))
    for (const [name] of others) joined.set(name, leader![0])
  }
  return joined
}
