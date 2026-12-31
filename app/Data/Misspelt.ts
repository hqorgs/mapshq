/**
 * One street under two spellings that differ in a letter: `Calle Pintor Miguel
 * Rasero` and, for one of its houses, `Calle Pintor Miguel Basero`. The name
 * alone says little, for `Eichenweg` and `Eschenweg` are often neighbours, and
 * `Calle Praderas de Irak` and `de Irán`. The houses tell: a street written
 * wrong has the other's buildings again, or the numbers it lacks between its
 * own, while two streets side by side have the same numbers across from each other.
 */

import { quoteSql } from './Staging'

/** A house as `housesSql` writes it: number, what follows it, latitude, longitude. */
export type House = readonly [number: number, suffix: string, lat: number, lon: number]

/** Two entries of one number this close are one building (metres). */
const SAME_BUILDING_M = 20
/** Two of one number this close, and not one building, stand in streets side by side. */
const BESIDE_M = 75
/** Farther away is another street of the same name, or another part of a long one. */
const FAR_M = 1000
/** The next house number is at most this many away, and stands within `30 + 8 * away` metres. */
const NEXT_NUMBERS = 10
/** Or, where numbers jump by dozens, the house is this close to the line between the numbers before and after it (metres), ... */
const ASIDE_M = 40
/** ... which are no farther apart than this. */
const LINE_M = 600

/**
 * Countries where numbers that only fill the other's gaps are enough. Elsewhere a register rarely has
 * a letter wrong, and streets named as a set (`Berkenwede`, `Beukenwede`) number on from each other.
 */
const FILLS_GAPS: ReadonlySet<string> = new Set(['BG', 'CA', 'ES', 'FI', 'GR', 'HU', 'IE', 'MX', 'PT', 'RO', 'SE', 'US'])

/** Words a letter apart that are both right. */
const OTHER_WORDS: ReadonlySet<string> = new Set(['julio junio', 'este oeste', 'dessous dessus', 'primera primero', 'segunda segundo', 'tercera tercero'])

/** Names of one town that differ in one letter of one word. `ids` is what conflation numbered: `{ id, r, lf, n }`. */
export function misspeltPairsSql(ids: string, out: string): string {
  const word = (list: string): string => `${list}[differ[1]]`
  return `COPY (
  WITH name AS (
    SELECT id, r, lf, n, string_split(n, ' ') AS w, left(n, 1) AS letter
    FROM read_json(${quoteSql(ids)}, format = 'newline_delimited', columns = {id: 'VARCHAR', r: 'VARCHAR', lf: 'VARCHAR', n: 'VARCHAR'})
    WHERE length(n) >= 6 GROUP BY ALL
  ),
  pair AS (
    SELECT a.id AS a, b.id AS b, a.w, b.w AS v, list_filter(range(1, len(a.w) + 1), lambda i: a.w[i] <> b.w[i]) AS differ
    FROM name a JOIN name b ON a.r = b.r AND a.lf = b.lf AND len(a.w) = len(b.w) AND a.letter = b.letter
    WHERE a.n < b.n AND a.id <> b.id AND abs(length(a.n) - length(b.n)) <= 1 AND damerau_levenshtein(a.n, b.n) = 1
  )
  SELECT a, b, ${word('w')} AS one, ${word('v')} AS other FROM pair
  WHERE len(differ) = 1 AND length(${word('w')}) >= 4 AND length(${word('v')}) >= 4
    AND regexp_full_match(${word('w')}, '\\p{L}+') AND regexp_full_match(${word('v')}, '\\p{L}+')
    AND NOT (regexp_full_match(${word('w')}, '[ivxl]+') AND regexp_full_match(${word('v')}, '[ivxl]+'))
  ORDER BY a, b
) TO ${quoteSql(out)} (FORMAT parquet)`
}

/** The houses of every street in `pairs`. `rows` has `id`, `number`, `lat` and `lon`. */
export function housesSql(rows: string, pairs: string): string {
  return `WITH house AS (
    SELECT DISTINCT r.id, TRY_CAST(regexp_extract(r.number, '^\\d+') AS INTEGER) AS n, lower(regexp_replace(r.number, '^\\d+\\s*', '')) AS s, round(r.lat, 4) AS lat, round(r.lon, 4) AS lon
    FROM ${rows} r JOIN (SELECT a AS id FROM read_parquet(${quoteSql(pairs)}) UNION SELECT b FROM read_parquet(${quoteSql(pairs)})) p ON p.id = r.id
    WHERE r.number IS NOT NULL
  )
  SELECT id, list([CAST(n AS VARCHAR), s, CAST(lat AS VARCHAR), CAST(lon AS VARCHAR)] ORDER BY n, s, lat, lon) AS houses FROM house WHERE n > 0 GROUP BY id`
}

const metres = (a: House, b: House): number => 111_195 * Math.hypot(a[2] - b[2], (a[3] - b[3]) * Math.cos(a[2] * Math.PI / 180))

/** Whether a house stands on the line between the numbers before and after its own. */
function isOnLine(house: House, larger: readonly House[]): boolean {
  let before: House | undefined
  let after: House | undefined
  for (const other of larger) {
    if (metres(house, other) > FAR_M)
      continue
    if (other[0] < house[0] && (!before || other[0] > before[0]))
      before = other
    if (other[0] > house[0] && (!after || other[0] < after[0]))
      after = other
  }
  if (!before || !after)
    return false
  const from = (other: House): [number, number] => [111_195 * (other[3] - house[3]) * Math.cos(house[2] * Math.PI / 180), 111_195 * (other[2] - house[2])]
  const [x, y] = from(before)
  const [dx, dy] = from(after).map((to, i) => to - [x, y][i]!) as [number, number]
  const length = Math.hypot(dx, dy)
  const along = length ? Math.max(0, Math.min(1, -(x * dx + y * dy) / length ** 2)) : 0
  return length <= LINE_M && Math.hypot(x + along * dx, y + along * dy) <= ASIDE_M
}

/** How many houses of `lesser` say that it is `larger` under another spelling; 0 when it is a street of its own. */
export function housesInCommon(lesser: readonly House[], larger: readonly House[], country: string): number {
  const at = Map.groupBy(larger, ([number]) => number)
  let same = 0
  let beside = 0
  let elsewhere = 0
  let between = 0
  for (const house of lesser) {
    const [number, suffix] = house
    const near = (at.get(number) ?? []).map(other => ({ other, m: metres(house, other) })).filter(({ m }) => m <= FAR_M)
    const nearest = Math.min(...near.map(({ m }) => m))
    if (nearest <= SAME_BUILDING_M)
      same++
    else if (nearest <= BESIDE_M)
      beside++
    else if (near.some(({ other }) => other[1] === suffix) || !larger.some(other => metres(house, other) <= FAR_M))
      elsewhere++
    else if (Array.from({ length: NEXT_NUMBERS }, (_, i) => i + 1).some(away => [number - away, number + away].some(next => at.get(next)?.some(other => metres(house, other) <= 30 + 8 * away))) || isOnLine(house, larger))
      between++
  }
  if (beside > same)
    return 0
  if (same * 2 > lesser.length && elsewhere * 5 <= lesser.length)
    return same
  return FILLS_GAPS.has(country) && elsewhere === 0 && (same + between) * 2 > lesser.length ? same + between : 0
}

export interface MisspeltPair { a: string, b: string, one: string, other: string }

/** The street each misspelt one goes to, by id: the one with more houses, where a single one has the most in common with it. */
export function joinMisspelt(pairs: readonly MisspeltPair[], houses: ReadonlyMap<string, readonly House[]>, country: string): Map<string, string> {
  const found = new Map<string, Array<{ to: string, common: number }>>()
  for (const { a, b, one, other } of pairs) {
    const [first, second] = [houses.get(a), houses.get(b)]
    if (!first?.length || !second?.length || OTHER_WORDS.has([one, other].sort().join(' ')))
      continue
    const [from, to] = first.length < second.length || (first.length === second.length && a < b) ? [a, b] : [b, a]
    const common = housesInCommon(houses.get(from)!, houses.get(to)!, country)
    if (common)
      found.set(from, [...found.get(from) ?? [], { to, common }])
  }
  const next = new Map<string, string>()
  for (const [from, ways] of found) {
    const most = Math.max(...ways.map(({ common }) => common))
    const best = ways.filter(({ common }) => common === most)
    if (best.length === 1)
      next.set(from, best[0]!.to)
  }
  // Every step leads to a street with more houses, or to a later id with as many, so this ends.
  const last = (id: string): string => next.has(id) ? last(next.get(id)!) : id
  return new Map([...next.keys()].map(id => [id, last(id)]))
}
