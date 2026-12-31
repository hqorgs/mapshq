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
 *
 * Portugal's register also writes the name of a villa, a farm or an annex
 * behind the street, with the street's own number apart (#435): `Rua 5 de
 * Outubro Casa das Hortências`, number 6. Those houses belong to the street.
 *
 * Greece's names have no word for a street, and its avenues are written with
 * theirs and without: `Λεωφ. Κηφισού` and `Κηφισού` (#473).
 *
 * Some communes of France have the village behind the names of their streets,
 * and the same streets again without it: 105 of La Teste-de-Buch's end in
 * `Pyla`, beside `Avenue des Alizés` there is `Avenue des Alizés Pyla` (#481).
 * So have Bari its Carbonara and Gijón its Somió.
 *
 * What else a register leaves out of a name is in `ShortNames.ts`.
 */

import { foldText } from '../Search/normalize'
import { isShortened, joinShortNames, kindSpellings } from './ShortNames'

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '))

/** The small words a register leaves out, folded, per country. */
const SMALL: Readonly<Record<string, ReadonlySet<string>>> = {
  ES: words('de del dels da do das dos la las el los les els as os'),
  PT: words('de da do das dos as os'),
  GR: words('leoforos leof lef'),
}

/** Spain's register has some streets with their kind in Spanish and in Catalan or Galician: `Avenida Diagonal` and `Avinguda Diagonal`. */
const KIND_IN_SPANISH: Readonly<Record<string, string>> = {
  avinguda: 'avenida', carrer: 'calle', placa: 'plaza', passeig: 'paseo', passatge: 'pasaje', cami: 'camino', travessia: 'travesia', rua: 'calle', praza: 'plaza', estrada: 'carretera',
}

/** What a name behind a Portuguese street starts with when it is a house's, also as misread from a form. */
const HOUSE = words('casa casas casinha quinta guinta ouinta quintinha casal casalinho vila villa villas vivenda moradia moradias solar chalet herdade familia anexo fraccao cci cxp cx caixa sn')
/** Those that say so by themselves; `Rua Nova Vila` may be the street's name. */
const HOUSE_ALONE = words('casa vivenda moradia chalet anexo cci cxp sn')
/** A name with more addresses is an estate with numbers of its own. */
const HOUSE_ADDRESSES = 3

/** How many streets of a French, Italian or Spanish commune end in a word, each beside the street without it, for that word to be a village's name. */
const VILLAGE_STREETS = 5
/** Words behind a name that make another street of it. */
const PART: Readonly<Record<string, ReadonlySet<string>>> = {
  FR: words('nord sud est ouest haut haute hauts hautes bas basse basses prolonge prolongee prolongees superieur superieure inferieur inferieure ancien ancienne neuf neuve nouveau nouvelle droite gauche bis ter'),
  IT: words('nord sud est ovest alta alto alte alti bassa basso basse bassi superiore inferiore sopra sotto vecchia vecchio nuova nuovo primo secondo terzo quarto prima seconda terza prolungamento centro destra sinistra interna interno esterna esterno grande piccola piccolo laterale traversa borgo bis ter'),
  ES: words('norte sur este oeste alto alta altos altas bajo baja bajos bajas arriba abajo nuevo nueva viejo vieja antiguo antigua primero primera segundo segunda tercero tercera cuarta interior exterior central centro transversal travesia trval paralela trasera prolongacion derecha izquierda grande pequeno pequena bis fase bloque sector parcela'),
}
/** Italy's farms are numbered in words: `Contrada Bucaletto Novantaquattro Uno`. */
const NUMBER_WORD = /(?:uno|due|tre|quattro|cinque|sei|sette|otto|nove|dieci|dici|anta|venti|trenta|cento)$/

/** Countries whose streets are there with a shortened word and in full, and those of `SMALL` (`ShortNames.ts`). */
const SHORTENS: ReadonlySet<string> = new Set(['BG', 'HU', 'MX', 'RO'])

/** Whether the registers of `country` write one street in two ways. */
export const writesTwoWays = (country: string): boolean => country in SMALL || SHORTENS.has(country)

/** Those, and the ones whose streets have a village behind them. */
const isJoined = (country: string): boolean => writesTwoWays(country) || country in PART

/** Cells to a degree: 220 m from south to north, and some 170 m from west to east. */
const CELLS = 500

/**
 * Where a staged row `row` stands, as DuckDB computes it: `postcode area|cell|cell`,
 * null without a postcode, but for Greece's, Romania's, Bulgaria's and Hungary's; undefined where names are left as they are.
 */
export function spotSql(country: string, row: string): string | undefined {
  if (!isJoined(country))
    return undefined
  // Portugal gives every side of a block its own last three digits. An avenue
  // of Greece runs through several areas, and half of its houses have no postcode.
  // Nor have many in the countries whose streets come from businesses.
  const area = ['GR', 'RO', 'BG', 'HU'].includes(country) ? `'${country}'` : country === 'PT' ? `regexp_replace(trim(${row}.postcode), '^(\\d{4})-?\\d{3}$', '\\1')` : `trim(${row}.postcode)`
  return `${area} || '|' || floor(${row}.lat * ${CELLS})::INTEGER || '|' || floor(${row}.lon * ${CELLS})::INTEGER`
}

/** Whether a house on `spot` has one of `spots` in its own cell or the next. */
function beside(spot: string, spots: ReadonlySet<string>): boolean {
  const [area, y, x] = spot.split('|')
  return [-1, 0, 1].some(dy => [-1, 0, 1].some(dx => spots.has(`${area}|${Number(y) + dy}|${Number(x) + dx}`)))
}

/** Whether most of the houses on `spots` stand beside the `others`. */
const standBeside = (spots: ReadonlySet<string>, others: ReadonlySet<string>): boolean =>
  spots.size > 0 && [...spots].filter(spot => beside(spot, others)).length * 2 >= spots.size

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
  if (country === 'GR') {
    const own = all.slice(small.has(all[0]!) ? 1 : 0, small.has(all.at(-1)!) ? -1 : undefined)
    return own.some(word => /[a-z]{3}/.test(word)) ? own.join(' ') : name
  }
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

/** What the street may be in a folded Portuguese name with a house's behind it, the shortest first. */
export function withoutHouseName(name: string): string[] {
  const all = name.split(' ')
  return all.flatMap((word, i) => {
    // `Rua Quinta da Casa Nova`: the small word belongs to what comes after it.
    if (i < 2 || !HOUSE.has(word) || SMALL.PT!.has(all[i - 1]!))
      return []
    if (i === all.length - 1 ? !HOUSE_ALONE.has(word) : (word === 'cx' || word === 'caixa') && all[i + 1] !== 'postal')
      return []
    return [all.slice(0, i).join(' ')]
  })
}

export interface RegisteredName {
  /** Folded, as it would key the street. */
  name: string
  addresses: number
  /** Where they stand (`spotSql`). */
  spots: readonly string[]
}

interface Known { addresses: number, spots: Set<string> }

/** The street each name of a commune goes by that has a village behind it (`VILLAGE_STREETS`). */
function withoutVillages(known: ReadonlyMap<string, Known>, parts: ReadonlySet<string>): Map<string, string> {
  const pairs = [...known].flatMap(([name, { spots }]) => {
    const all = name.split(' ')
    const village = all.pop()!
    const plain = all.join(' ')
    const street = all.length > 1 && /^[a-z]{3,}$/.test(village) && !parts.has(village) && !NUMBER_WORD.test(village) ? known.get(plain) : undefined
    return street && standBeside(spots, street.spots) ? [{ village, name, plain }] : []
  })
  return new Map([...Map.groupBy(pairs, pair => pair.village).values()]
    .flatMap(group => group.length >= VILLAGE_STREETS ? group.map(({ name, plain }): [string, string] => [name, plain]) : []))
}

/** The name each of a town's `names` goes by, for those that go by another's. */
export function joinSmallWords(names: readonly RegisteredName[], country: string): Map<string, string> {
  const joined = new Map<string, string>()
  if (!isJoined(country))
    return joined
  const known = new Map<string, Known>()
  for (const { name, addresses, spots } of names) {
    const entry = known.get(name) ?? { addresses: 0, spots: new Set() }
    entry.addresses += addresses
    for (const spot of spots) entry.spots.add(spot)
    known.set(name, entry)
  }
  /** The streets that go by themselves after `before`, joined where one has more of its name (#482). */
  const whole = (before: ReadonlyMap<string, string>): Map<string, string> => {
    const left = [...known].filter(([name]) => !before.has(name)).map(([name, { addresses, spots }]) => ({ name, addresses, at: spots }))
    const all = new Map([...before, ...joinShortNames(left, country, standBeside)])
    const last = (name: string): string => all.has(name) ? last(all.get(name)!) : name
    return new Map([...all.keys()].map(name => [name, last(name)]))
  }
  const villages = PART[country] ? withoutVillages(known, PART[country]) : new Map<string, string>()
  if (!SMALL[country])
    return whole(villages)
  /** The names that go by themselves, the largest first, by their key. */
  const streets = new Map<string, Array<[string, Known]>>()
  for (const [key, group] of Map.groupBy(known, ([name]) => withoutSmallWords(name, country))) {
    const leaders: typeof group = []
    for (const entry of group.sort(([a, x], [b, y]) => y.addresses - x.addresses || (a < b ? -1 : 1))) {
      const leader = leaders.find(([, other]) => standBeside(entry[1].spots, other.spots))
      if (leader)
        joined.set(entry[0], leader[0])
      else
        leaders.push(entry)
    }
    streets.set(key, leaders)
  }
  if (country !== 'PT')
    return whole(new Map([...joined, ...villages]))
  const houses = new Map<string, string>()
  for (const [name, { addresses, spots }] of [...streets.values()].flat()) {
    const street = (addresses <= HOUSE_ADDRESSES ? withoutHouseName(name) : [])
      .flatMap(plain => streets.get(withoutSmallWords(plain, country)) ?? [])
      .find(([, other]) => other.addresses >= addresses && standBeside(spots, other.spots))
    if (street)
      houses.set(name, street[0])
  }
  // `Rua X Casa 5 Anexo` goes by Rua X, and not by a house on it.
  return whole(new Map([...joined, ...houses]))
}

/** The share of a Greek street's houses that must call it an avenue for it to be shown as one. */
const AVENUE_SHARE = 0.05

/**
 * How a street with several spellings is shown. An avenue of Greece is shown
 * as one, whichever half of its houses says so, unless hardly any does
 * (`AVENUE_SHARE`): a shop or two on Athens' `Μεγάλου Αλεξάνδρου` call it an
 * avenue. `houses` says how many each spelling has. A name with a
 * shortened word is shown in full where a register has it so. Portugal's register drops the
 * small words and never adds one, so the name with the most of them is whole. A
 * `de` right behind the kind of street says little: `Rua de Amélia Rey Colaço`.
 * Elsewhere one is shown without the village behind it, and with its kind.
 */
export function fullestSpelling(street: string, spellings: readonly string[], country: string, houses?: ReadonlyMap<string, number>): string {
  /** The same with its words in full, where a register has it so. */
  const inFull = (name: string): string => [...spellings].sort()
    .reduce((best, other) => foldText(other).length > foldText(best).length && isShortened(foldText(other), foldText(best), country) ? other : best, name)
  if (country !== 'PT' && country !== 'GR') {
    const shown = (names: readonly string[]): string | undefined => [...spellings].sort().find(name => names.includes(foldText(name)))
    const whole = foldText(street)
    const plain = PART[country] ? whole.replace(/ [a-z]{3,}$/, '') : whole
    const without = (plain === whole ? undefined : shown([plain])) ?? street
    return inFull(shown(kindSpellings(foldText(without), country)) ?? without)
  }
  if (spellings.length < 2)
    return street
  const key = withoutSmallWords(foldText(street), country)
  if (country === 'GR') {
    const isAvenue = (name: string): boolean => foldText(name) !== key && withoutSmallWords(foldText(name), country) === key
    const count = (names: readonly string[]): number => names.reduce((sum, name) => sum + (houses?.get(name) ?? 0), 0)
    const shown = isAvenue(street) || (houses && count(spellings.filter(isAvenue)) < AVENUE_SHARE * count(spellings)) ? street : [...spellings].sort().find(isAvenue) ?? street
    return inFull(shown)
  }
  const count = (name: string): number => foldText(name).split(' ').filter((word, i) => SMALL.PT!.has(word) && !(i === 1 && word === 'de')).length
  return inFull([street, ...spellings.filter(name => withoutSmallWords(foldText(name), country) === key).sort()]
    .reduce((best, name) => count(name) > count(best) ? name : best))
}
