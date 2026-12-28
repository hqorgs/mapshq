/**
 * One street that its register writes in two ways, with and without the small
 * words (#418): `Rua das Amoreiras` and `Rua Amoreiras`, `Calle la Parra` and
 * `Calle Parra`. The registers of Portugal and Spain have many of them in one
 * town, each with a part of the houses. Mexico's has them too, but its house
 * numbers go on from one to the other no more than between any two streets.
 *
 * Two such names in one town are one street where most of the lesser one's
 * houses stand beside the other's, in the same postcode area. It goes by the
 * spelling with the most addresses, so its id stays, and is found by both.
 */

import { foldText } from '../Search/normalize'

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '))

/** The small words a register leaves out, folded, per country. */
const SMALL: Readonly<Record<string, ReadonlySet<string>>> = {
  ES: words('de del dels da do das dos la las el los les els as os'),
  PT: words('de da do das dos as os'),
}

/** Spain's register has some streets with their kind in Spanish and in Catalan or Galician: `Avenida Diagonal` and `Avinguda Diagonal`. */
const KIND_IN_SPANISH: Readonly<Record<string, string>> = {
  avinguda: 'avenida', carrer: 'calle', placa: 'plaza', passeig: 'paseo', passatge: 'pasaje', cami: 'camino', travessia: 'travesia', rua: 'calle', praza: 'plaza', estrada: 'carretera',
}

/** Whether the registers of `country` write one street in two ways. */
export const writesTwoWays = (country: string): boolean => country in SMALL

/** Cells to a degree: 220 m from south to north, and some 170 m from west to east. */
const CELLS = 500

/**
 * Where a staged row `row` stands, as DuckDB computes it: `postcode area|cell|cell`,
 * null without a postcode; undefined where names are left as they are.
 */
export function spotSql(country: string, row: string): string | undefined {
  if (!SMALL[country])
    return undefined
  // Portugal gives every side of a block its own last three digits.
  const area = country === 'PT' ? `regexp_replace(trim(${row}.postcode), '^(\\d{4})-?\\d{3}$', '\\1')` : `trim(${row}.postcode)`
  return `${area} || '|' || floor(${row}.lat * ${CELLS})::INTEGER || '|' || floor(${row}.lon * ${CELLS})::INTEGER`
}

/** Whether a house on `spot` has one of `spots` in its own cell or the next. */
function beside(spot: string, spots: ReadonlySet<string>): boolean {
  const [area, y, x] = spot.split('|')
  return [-1, 0, 1].some(dy => [-1, 0, 1].some(dx => spots.has(`${area}|${Number(y) + dy}|${Number(x) + dx}`)))
}

/**
 * A folded name without its small words. The first word is the kind of street
 * and the last may be the name itself (`Andador E`, `Rua do O`), so both stay,
 * the kind in Spanish.
 */
export function withoutSmallWords(name: string, country: string): string {
  const small = SMALL[country]
  if (!small)
    return name
  const all = name.split(' ')
  if (country === 'ES' && all.length > 1)
    all[0] = KIND_IN_SPANISH[all[0]!] ?? all[0]!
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
  /** Where they stand (`spotSql`). */
  spots: readonly string[]
}

/** The name each of a town's `names` goes by, for those that go by another's. */
export function joinSmallWords(names: readonly RegisteredName[], country: string): Map<string, string> {
  const joined = new Map<string, string>()
  if (!SMALL[country])
    return joined
  const known = new Map<string, { addresses: number, spots: Set<string> }>()
  for (const { name, addresses, spots } of names) {
    const entry = known.get(name) ?? { addresses: 0, spots: new Set() }
    entry.addresses += addresses
    for (const spot of spots) entry.spots.add(spot)
    known.set(name, entry)
  }
  for (const group of Map.groupBy(known, ([name]) => withoutSmallWords(name, country)).values()) {
    if (group.length < 2)
      continue
    const leaders: typeof group = []
    for (const entry of group.sort(([a, x], [b, y]) => y.addresses - x.addresses || (a < b ? -1 : 1))) {
      const { spots } = entry[1]
      const leader = leaders.find(([, other]) => spots.size > 0 && [...spots].filter(spot => beside(spot, other.spots)).length * 2 >= spots.size)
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
