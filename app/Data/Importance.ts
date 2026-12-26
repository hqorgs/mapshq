/**
 * Importance (#36): one integer per street and place document, the final
 * ranking tie-break and the collection's default sort.
 *
 * Formula version 2. Every input is squashed with a capped log so one huge
 * value cannot dominate, then blended with fixed weights and scaled to an
 * integer in `[0, IMPORTANCE_MAX]`, the same scale in every country:
 *
 *   L(x, cap) = ln(1 + min(x, cap)) / ln(1 + cap)
 *
 *   street = 0.50 L(addresses on the street, 2 000)
 *          + 0.35 L(locality size, 2 000 000)
 *          + 0.15 road class
 *          + 0.25 L(Wikipedia articles about it, 100)
 *
 *   place  = 0.60 L(population, 10 000 000) + 0.40 admin weight
 *
 * Locality size is the locality's population when known (GeoNames, #29),
 * else its address count times `PEOPLE_PER_ADDRESS`. Road class is 1 for a
 * route number (`D 123`, `N 7`, `A 6`, `US 1`, `B 96`) or a source that
 * marks the road as major, 0.6 for a named major road type (boulevard,
 * avenue, highway, ...), 0 otherwise. Admin weight is 1 for a country,
 * 0.85 for a region, 0.7 for a district, 0.55 for a city, 0.35 for a town,
 * 0.2 for a village or hamlet.
 *
 * The articles come on top (#328): a street nobody wrote about keeps the value
 * version 1 gave it, and a street people know, by `KnownStreets`, stands before a
 * longer one of the same name. The sum is capped at `IMPORTANCE_MAX`.
 *
 * More addresses never lower the value (every term is non-decreasing in
 * its input), and the result is always an integer, never null. Changing
 * any constant here changes the output, so it must bump
 * `IMPORTANCE_VERSION`, which every manifest records.
 */

export const IMPORTANCE_VERSION = 2
/** Matches `config.mapshq.rank.importanceCeiling`. */
export const IMPORTANCE_MAX = 1_000_000
export const PEOPLE_PER_ADDRESS = 2

const W_ADDRESSES = 0.5
const W_LOCALITY = 0.35
const W_ROAD = 0.15
const W_ARTICLES = 0.25
const CAP_ARTICLES = 100
const CAP_ADDRESSES = 2_000
const CAP_LOCALITY = 2_000_000
const W_POPULATION = 0.6
const W_ADMIN = 0.4
const CAP_POPULATION = 10_000_000

export const ADMIN_WEIGHT = {
  country: 1,
  region: 0.85,
  district: 0.7,
  city: 0.55,
  town: 0.35,
  village: 0.2,
} as const
export type AdminLevel = keyof typeof ADMIN_WEIGHT

/** Folded street-type words that name a major road. */
export const MAJOR_ROAD_WORDS: ReadonlySet<string> = new Set([
  'boulevard', 'bd', 'bvd', 'avenue', 'av', 'ave', 'cours', 'quai', 'allee', 'route', 'rte',
  'highway', 'hwy', 'freeway', 'expressway', 'parkway', 'pkwy', 'motorway',
  'chaussee', 'damm', 'ring', 'bundesstrasse', 'landstrasse',
  'rambla', 'paseo', 'viale', 'corso', 'aleja', 'al', 'trida', 'calea', 'bulevar', 'bulevardul',
])

/**
 * A route number as written in a street name: a road-class prefix and a
 * number (`D 123`, `RN7`, `A 6`, `US 1`, `I 95`, `SS 1`, `B 96`, `M 25`), or
 * a French `route nationale|départementale` with a number. Input is folded.
 * Excludes directional numbered streets (`n 5 ave`, `e 14 st`, `s 3 rd`).
 */
const ROUTE_NUMBER = /(?:^|\s)(?:(?:r[nd]|us|sr|ss|sp|cr|st)\s?\d{1,4}[a-z]?(?:\s|$)|[adnbcmegi]\s?\d{1,4}[a-z]?(?!\s*(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|pl|place|way|ter|terrace)\b)(?:\s|$))|route (?:nationale|departementale|communale) \d+/

export type RoadClass = 'route' | 'major' | 'minor'

/** The road class of a folded street name. `marked` is a source's own major-road flag. */
export function roadClass(foldedName: string, marked = false): RoadClass {
  if (marked || ROUTE_NUMBER.test(foldedName)) return 'route'
  const words = foldedName.split(' ')
  return words.some(w => MAJOR_ROAD_WORDS.has(w)) ? 'major' : 'minor'
}

const ROAD_SCORE: Record<RoadClass, number> = { route: 1, major: 0.6, minor: 0 }

function squash(x: number, cap: number): number {
  const v = Number.isFinite(x) && x > 0 ? Math.min(x, cap) : 0
  return Math.log1p(v) / Math.log1p(cap)
}

function scale(score: number): number {
  return Math.max(0, Math.min(IMPORTANCE_MAX, Math.round(score * IMPORTANCE_MAX)))
}

export interface StreetImportanceInput {
  /** Address points on the street (0 for streets without points). */
  addresses: number
  /** Address points in the street's locality. */
  localityAddresses: number
  /** Population of the locality when known. */
  localityPopulation?: number | null
  /** Folded street name. */
  name: string
  /** The source marks the road as major or numbered. */
  markedMajor?: boolean
  /** Wikipedia articles about the street (`KnownStreets`, #328). */
  articles?: number
}

/** Locality size used by the formula: population, else addresses times `PEOPLE_PER_ADDRESS`. */
export function localitySize(input: Pick<StreetImportanceInput, 'localityAddresses' | 'localityPopulation'>): number {
  return input.localityPopulation && input.localityPopulation > 0 ? input.localityPopulation : input.localityAddresses * PEOPLE_PER_ADDRESS
}

export function streetImportance(input: StreetImportanceInput): number {
  const score = W_ADDRESSES * squash(input.addresses, CAP_ADDRESSES)
    + W_LOCALITY * squash(localitySize(input), CAP_LOCALITY)
    + W_ROAD * ROAD_SCORE[roadClass(input.name, input.markedMajor)]
    + W_ARTICLES * squash(input.articles ?? 0, CAP_ARTICLES)
  return scale(score)
}

export interface PlaceImportanceInput {
  population: number | null | undefined
  level: AdminLevel
}

export function placeImportance(input: PlaceImportanceInput): number {
  return scale(W_POPULATION * squash(input.population ?? 0, CAP_POPULATION) + W_ADMIN * ADMIN_WEIGHT[input.level])
}
