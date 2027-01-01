/**
 * American street names, compared. The registers and the Census Bureau write
 * one street in many ways; ranges (`TigerRanges.ts`), streets without address
 * points (`StreetGaps.ts`) and a town's own names are joined by what they share.
 */

import { canonicalText } from '../Search/CountryProfile'
import { foldText } from '../Search/normalize'
import { roadNumberKey } from '../Search/numberedRoads'
import { numberedKey } from '../Search/numberedStreets'
import { profileFor } from '../Search/profiles/index'
import { NORTH_AMERICAN_DIRECTIONALS } from '../Search/profiles/languages'
import { US_TYPES_AFTER, US_TYPES_BEFORE, US_TYPES_IN_REGISTERS } from '../Search/profiles/usStreetTypes'

/**
 * The US match key of a street name: folded, street types and directionals
 * in one form, and a number in one spelling, whether it is the street's name
 * (`5th Ave` and New York City's `5 Avenue`) or a road's (`Co Rd 12`, `CR 12`).
 * A street type in its official short form is the word it stands for: the
 * Census writes `Laurel Crst` and `N Cll Seis`, the registers Laurel Crest and
 * North Calle Seis. So is a county's own: Alameda has `Mission Bl` and `Oak Wy`
 * where the Census has Mission Blvd and Oak Way (#349).
 */
export function usStreetMatcher(): (street: string) => string {
  const profile = profileFor('US')
  if (!profile)
    throw new Error('No US country profile')
  const cache = new Map<string, string>()
  return (street) => {
    let key = cache.get(street)
    if (key === undefined) {
      key = roadNumberKey(numberedKey(canonicalText(writtenOut(street, profile.nameEndings), profile), profile))
      cache.set(street, key)
    }
    return key
  }
}

export const DIRECTIONS: ReadonlySet<string> = new Set(Object.entries(NORTH_AMERICAN_DIRECTIONALS).flat())

/** What the Census Bureau's files write behind a street and no table lists (`NorthAmericanNames.ts` writes them out, #477). */
const CENSUS_ENDINGS: ReadonlyMap<string, string> = new Map([['exd', 'extended'], ['spr', 'spur']])

/** A folded name with the short forms that open and close it written out; a name of one word is that word. */
function writtenOut(street: string, nameEndings: ReadonlyMap<string, string>): string {
  // Two counties of Texas stand before their roads' names, and Washington County's number in Arkansas behind them:
  // `Vz County Road 3501`, `Rs Co Rd1622`, `Vz 4811`, `Bottoms Wc 4692`.
  const words = foldText(street).replace(/^(?:vz|rs) (?:(?:county|counrt|co) (?:rd|road) ?|cr )?(?=\d)/, 'county road ').replace(/^(?:vz|rs) (?:county|co) (?:private|prv|pvt) (?:rd|road) (?=\d)/, 'private road ').replace(/(?<=\S) wc \d+$/, '').split(' ')
  const first = words.length > 2 && DIRECTIONS.has(words[0]!) ? 1 : 0
  const last = words.length > 2 && DIRECTIONS.has(words.at(-1)!) ? words.length - 2 : words.length - 1
  if (last > first) {
    // `Avenida Cochise` is an avenue, as the Census' `Ave Cochise` reads.
    words[first] = words[first] === 'avenida' ? 'avenue' : US_TYPES_BEFORE.get(words[first]!) ?? words[first]!
    // `Co Rd Cv` is Dane County's highway CV, and no cove.
    if (!(words[last]!.length <= 2 && /^(?:rd|road|hwy|highway|cth)$/.test(words[last - 1]!)))
      words[last] = US_TYPES_AFTER.get(words[last]!) ?? US_TYPES_IN_REGISTERS.get(words[last]!) ?? nameEndings.get(words[last]!) ?? CENSUS_ENDINGS.get(words[last]!) ?? words[last]!
  }
  return words.join(' ')
}

/** A county's road by its number or letters, however much of the county's word it has: `Co Rd 13`, `Road 13`, `County Lane 34`, `Lane G`. */
const LOCAL_ROAD = new RegExp(`^(?:co |county )?(rd|ln) ((?:\\d+(?: \\d+)*[a-z]?|[a-z]{1,2}\\d{0,5}[a-z]?)(?: (?:${[...DIRECTIONS].join('|')}))?)$`)
/** A main road by its number or letters, with or without whose it is: `State Hwy 189`, `Highway 189`, `Route 9`. */
const MAIN_ROAD = /^(us |state |)(?:hwy|rte) ((?:\d|[a-z]{1,2}$).*)$/

/**
 * What a street is called by one register and not by the next: its name with and without a street type, a county's road
 * without the county, a highway without its state. Two names that both have something more are two streets: `Royal Port Dr`
 * and `Royal Port Ct`, `US Hwy 9` and `State Hwy 9`.
 */
export function looserNames(key: string): { gives: string[], asks: string } {
  const isType = (word: string | undefined): boolean => word !== undefined && profileFor('US')!.streetTypes.has(word)
  const local = LOCAL_ROAD.exec(key)
  if (local)
    return { gives: [`local ${local[1]} ${local[2]}`], asks: `local ${local[1]} ${local[2]}` }
  const main = MAIN_ROAD.exec(key)
  if (main) {
    const [, whose, number] = main
    return whose ? { gives: [`any hwy ${number}`], asks: `only hwy ${number}` } : { gives: [`any hwy ${number}`, `only hwy ${number}`], asks: `any hwy ${number}` }
  }
  const words = key.split(' ')
  const behind = words.length > 2 && DIRECTIONS.has(words.at(-1)!) && isType(words.at(-2)) ? [words.pop()!] : []
  // `North St` has no other name.
  if (words.length > 1 && isType(words.at(-1)) && !(words.length === 2 && DIRECTIONS.has(words[0]!))) {
    const name = [...words.slice(0, -1), ...behind].join(' ')
    return { gives: [`any ${name}`], asks: `only ${name}` }
  }
  return { gives: [`any ${key}`, `only ${key}`], asks: `any ${key}` }
}

/** What the record id of a row begins with that tells a register's street its type (`StreetGaps.ts`). */
export const TYPE_ROW = 'type-'

/** Street types the search takes for a part of the name, so that it finds `Fox Run` by both words. */
export const MORE_TYPES: ReadonlySet<string> = new Set(['bend', 'cove', 'crossing', 'loop', 'pass', 'path', 'pike', 'row', 'run', 'trace', 'walk', 'way'])

/**
 * What a street name says of its type, by match key. `bare` is the name of one that may have lost its type, undefined
 * for a road by its number; `typeless` what a register calls the street that leaves the type out. `Fox Run` is both: it
 * may be Fox Run Road, and is `Fox` to such a register. `16th Ave` is `16th`.
 */
export function typeForms(key: string): { bare?: string, typeless: string[] } {
  const { asks } = looserNames(key)
  const [whole, ...words] = asks.split(' ')
  if (whole === 'local' || MAIN_ROAD.test(key))
    return { typeless: [] }
  const plain = (name: readonly string[]): string => name.map(word => word.replace(/^(\d+)(?:st|nd|rd|th)$/, '$1')).join(' ')
  if (whole === 'only')
    return { typeless: [plain(words)] }
  const behind = words.length > 2 && DIRECTIONS.has(words.at(-1)!) ? [words.at(-1)!] : []
  const name = words.slice(0, words.length - behind.length)
  const isTyped = name.length > 1 && MORE_TYPES.has(name.at(-1)!) && !(name.length === 2 && DIRECTIONS.has(name[0]!))
  return { bare: plain(words), typeless: isTyped ? [plain([...name.slice(0, -1), ...behind])] : [] }
}

export interface PlacedName {
  /** Folded, as it would key the street. */
  name: string
  /** Its addresses with a number. */
  houses: number
  sources: readonly string[]
  /** Whether the Census knows the street of a register without its type by this name only (`StreetGaps.ts`). */
  census?: boolean
  /** Where its rows stand: the outermost degrees. */
  south: number
  north: number
  west: number
  east: number
}

/** A street's rows may reach this many degrees beyond those of the other, some 400 m: sources end at other houses. */
const BEYOND = 0.004
/** A name with at most this share of the other's houses is a slip of their one source. */
const FEW = 0.1

const within = (one: PlacedName, other: PlacedName): boolean =>
  one.south >= other.south - BEYOND && one.north <= other.north + BEYOND && one.west >= other.west - BEYOND && one.east <= other.east + BEYOND
const touches = (one: PlacedName, other: PlacedName): boolean =>
  one.south <= other.north + BEYOND && one.north >= other.south - BEYOND && one.west <= other.east + BEYOND && one.east >= other.west - BEYOND

/**
 * Whether two names of one street in a town can be: from sources of their own, or the lesser only a few houses of the
 * same source, or the Census says so. One that has many houses under both has two streets, as Boston has Union Park and
 * Union Park Street.
 */
const mayBeOne = (lesser: PlacedName, other: PlacedName): boolean =>
  within(lesser, other) && (other.census || lesser.houses <= other.houses * FEW || (lesser.houses <= other.houses * 2 && !lesser.sources.some(source => other.sources.includes(source))))

/**
 * The name each of a town's `names` goes by, for those that go by another's (#480): `Royal Port` by Royal Port Drive,
 * where no street of another type has the name, `Highway 189` by State Highway 189, and of `Road 13` and `County Road 13`
 * the one with fewer houses by the other. Santa Cruz County's register leaves the type out, and the national file has it.
 */
export function joinStreetTypes(names: readonly PlacedName[], keyOf = usStreetMatcher()): Map<string, string> {
  const known = new Map<string, PlacedName>()
  for (const entry of names) {
    const same = known.get(entry.name)
    known.set(entry.name, same
      ? { name: entry.name, houses: same.houses + entry.houses, sources: [...new Set([...same.sources, ...entry.sources])], census: same.census || entry.census, south: Math.min(same.south, entry.south), north: Math.max(same.north, entry.north), west: Math.min(same.west, entry.west), east: Math.max(same.east, entry.east) }
      : entry)
  }
  const all = [...known.values()].filter(({ name }) => name)
    .sort((a, b) => b.houses - a.houses || (a.name < b.name ? -1 : 1))
    .map((entry) => {
      const key = keyOf(entry.name)
      return { entry, key, asks: looserNames(key).asks, ...typeForms(key) }
    })
  const joined = new Map<string, string>()
  /** Joins `one` to the largest of `others`, where those are one street. */
  const join = (one: typeof all[number], others: typeof all): void => {
    const found = others.filter(other => other.key !== one.key && within(one.entry, other.entry))
    if (new Set(found.map(({ key }) => key)).size === 1 && mayBeOne(one.entry, found[0]!.entry))
      joined.set(one.entry.name, found[0]!.entry.name)
  }

  const typed = new Map<string, typeof all>()
  for (const one of all) {
    for (const name of one.typeless)
      typed.set(name, [...typed.get(name) ?? [], one])
  }
  for (const one of all) {
    if (one.bare !== undefined)
      join(one, typed.get(one.bare) ?? [])
  }

  const roads = Map.groupBy(all.filter(({ key, asks }) => asks.startsWith('local ') || MAIN_ROAD.test(key)), ({ asks }) => asks.replace(/^(?:any|only) /, ''))
  for (const [road, group] of roads) {
    // Of a county's roads neither name says more.
    if (road.startsWith('local ')) {
      for (const [i, one] of group.entries()) join(one, group.slice(0, i).filter(({ entry }) => !joined.has(entry.name)))
      continue
    }
    const owned = group.filter(({ asks }) => asks.startsWith('only '))
    // A town has one road of a number where only the state, or only the country, has one.
    const isOne = new Set(owned.map(({ key }) => key)).size === 1 && !roads.has(road.replace(/^hwy /, 'local rd '))
    for (const one of group.filter(({ asks }) => asks.startsWith('any '))) {
      const met = isOne ? owned.find(({ entry }) => touches(one.entry, entry)) : undefined
      if (met)
        joined.set(one.entry.name, met.entry.name)
      else
        join(one, owned)
    }
  }
  // `Fox` is Fox Run, and that Fox Run Road.
  const last = (name: string): string => joined.has(name) ? last(joined.get(name)!) : name
  return new Map([...joined.keys()].map(name => [name, last(name)]))
}

/** How a street written with and without its type is shown: with it. */
export function typedSpelling(street: string, spellings: readonly string[]): string {
  if (spellings.length < 2)
    return street
  const keyOf = usStreetMatcher()
  const key = keyOf(street)
  const { bare } = typeForms(key)
  if (bare !== undefined)
    return spellings.find(spelling => typeForms(keyOf(spelling)).typeless.includes(bare)) ?? street
  const own = looserNames(key).asks
  if (!own.startsWith('any '))
    return street
  return spellings.find(spelling => looserNames(keyOf(spelling)).asks === own.replace('any ', 'only ')) ?? street
}

const MARK_BETWEEN_VOWELS = /(?<=[aeiouāēīōū])['’‘ʻʼ`](?=[aeiouāēīōū])/gi

/**
 * A name without the marks between its vowels (#485), undefined where it has none: `Maka'ala Street` as `Makaala
 * Street`. The Census writes nearly all Hawaiian names so. The mark in `O'Connor` stands before a consonant and stays.
 */
export function withoutVowelMarks(name: string): string | undefined {
  const plain = name.replace(MARK_BETWEEN_VOWELS, '')
  return plain === name ? undefined : plain
}
