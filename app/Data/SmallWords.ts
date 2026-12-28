/**
 * One street that its register writes in two ways, with and without the small
 * words (#418): `Rua das Amoreiras` and `Rua Amoreiras`, `Calle la Parra` and
 * `Calle Parra`. The registers of Portugal, Spain and Mexico have many of them
 * in one town, each with a part of the houses.
 *
 * Two such names in one town and one postcode area are one street. It goes by
 * the spelling with the most addresses, so its id stays, and is found by both.
 */

import { foldText } from '../Search/normalize'

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '))

/** The small words a register leaves out, folded, per country. */
const SMALL: Readonly<Record<string, ReadonlySet<string>>> = {
  ES: words('de del dels da do das dos la las el los les els as os'),
  MX: words('de del la las el los'),
  PT: words('de da do das dos as os'),
}

/** Whether the registers of `country` write one street in two ways. */
export const writesTwoWays = (country: string): boolean => country in SMALL

/** The part of a postcode that a whole neighbourhood shares, as DuckDB computes it from the column `postcode`; undefined where names are left as they are. */
export function postcodeAreaSql(country: string, postcode: string): string | undefined {
  if (!SMALL[country])
    return undefined
  // Portugal gives every side of a block its own last three digits.
  return country === 'PT' ? `regexp_replace(trim(${postcode}), '^(\\d{4})-?\\d{3}$', '\\1')` : `trim(${postcode})`
}

/**
 * A folded name without its small words. The first word is the kind of street
 * and the last may be the name itself (`Andador E`, `Rua do O`), so both stay.
 */
export function withoutSmallWords(name: string, country: string): string {
  const small = SMALL[country]
  if (!small)
    return name
  const all = name.split(' ')
  return all.filter((word, i) => {
    if (i === 0 || i === all.length - 1)
      return true
    // `Calle L'Esquirol`: Catalan's article before a vowel, and no letter of its own.
    if (country === 'ES' && (word === 'l' || word === 'd'))
      return !/^[aeiouh][a-z]/.test(all[i + 1]!)
    return !small.has(word)
  }).join(' ')
}

export interface RegisteredName {
  /** Folded, as it would key the street. */
  name: string
  addresses: number
  /** The postcode areas it has addresses in. */
  areas: readonly string[]
}

/** The name each of a town's `names` goes by, for those that go by another's. */
export function joinSmallWords(names: readonly RegisteredName[], country: string): Map<string, string> {
  const joined = new Map<string, string>()
  if (!SMALL[country])
    return joined
  const known = new Map<string, { addresses: number, areas: Set<string> }>()
  for (const { name, addresses, areas } of names) {
    const entry = known.get(name) ?? { addresses: 0, areas: new Set() }
    entry.addresses += addresses
    for (const area of areas) entry.areas.add(area)
    known.set(name, entry)
  }
  for (const group of Map.groupBy(known, ([name]) => withoutSmallWords(name, country)).values()) {
    if (group.length < 2)
      continue
    const leaders: typeof group = []
    for (const entry of group.sort(([a, x], [b, y]) => y.addresses - x.addresses || (a < b ? -1 : 1))) {
      const leader = leaders.find(([, { areas }]) => !areas.isDisjointFrom(entry[1].areas))
      if (leader)
        joined.set(entry[0], leader[0])
      else
        leaders.push(entry)
    }
  }
  return joined
}

/**
 * How a street with several spellings is shown. Portugal's register drops the
 * small words and never adds one, so the name with the most of them is whole. A
 * `de` right behind the kind of street says little: `Rua de Amélia Rey Colaço`.
 */
export function fullestSpelling(street: string, spellings: readonly string[], country: string): string {
  if (country !== 'PT' || spellings.length < 2)
    return street
  const key = withoutSmallWords(foldText(street), country)
  const count = (name: string): number => foldText(name).split(' ').filter((word, i) => SMALL.PT!.has(word) && !(i === 1 && word === 'de')).length
  return [street, ...spellings.filter(name => withoutSmallWords(foldText(name), country) === key).sort()]
    .reduce((best, name) => count(name) > count(best) ? name : best)
}
