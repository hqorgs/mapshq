/**
 * One American town under two spellings (#484). Registers write `Duquoin` and
 * `Du Quoin`, `Ft. Gibson` and `Fort Gibson`, and for a house or two `Eagle
 * Pas`, so a street of the town was there once for each.
 *
 * Only towns that share a ZIP code are compared, or a stretch of ground: a
 * quarter of the houses in several states have no ZIP code, and none of
 * California's. The post's name for the code counts too, for 22,000 houses of
 * St Charles in Missouri have no other. A space or a shortened word makes no
 * other town. A letter does, `Patton` surrounds `Paxton`: such a name is a slip
 * only where no place near it is called that, beside the ZIP code's own town or
 * one that is a place, and when it has few houses or streets that the town has too.
 *
 * Two towns in one name, `Lakehills/Pipe Creek`, are the one the post has there,
 * else the first that is a place. Behind a comma it takes the post's, `Ozona, Tx`:
 * `Eagle Ridge Acres, Phase II` is no town's.
 */

import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import { editDistance } from '../Search/MemoryStreetIndex'
import { foldText } from '../Search/normalize'
import { haversineMeters } from '../Search/StreetIndex'
import type { IsPlace } from './SmallWords'
import { quoteSql } from './Staging'

/** Countries whose registers write towns in two ways. */
export const writesTownsTwice = (country: string): boolean => country.toUpperCase() === 'US'

/** What the addresses of one ZIP code, or of one stretch of ground, call their town. */
export interface WrittenTown {
  region: string
  /** The ZIP code, or `cell 381 -892` for a tenth of a degree. */
  code: string
  town: string
  addresses: number
  /** The town the post has for the code. */
  post: string | null
  lat: number
  lng: number
}

export interface TownSpelling { region: string, written: string, town: string }

/** Two names a letter apart, too many addresses under the first to be a slip by that alone. */
export interface AlikeTowns { region: string, a: string, b: string }

const IN_FULL: Readonly<Record<string, string>> = {
  bch: 'beach',
  calif: 'california',
  ctr: 'center',
  cty: 'city',
  ests: 'estates',
  fls: 'falls',
  ft: 'fort',
  gdns: 'gardens',
  hbr: 'harbor',
  hghts: 'heights',
  hgts: 'heights',
  hts: 'heights',
  jct: 'junction',
  lk: 'lake',
  mt: 'mount',
  mtn: 'mountain',
  pk: 'park',
  pt: 'point',
  spg: 'spring',
  spgs: 'springs',
  sprgs: 'springs',
  st: 'saint',
  ste: 'sainte',
  twp: 'township',
  vlg: 'village',
  vly: 'valley',
}

/** A slip has at most this share of the town's addresses there, or as many of its streets. */
const SLIP_SHARE = 0.05
const COMMON_STREETS = 0.25
const LEAST_LETTERS = 5
/** A place is the one an address names only this near to it. */
const NEAR_M = 30_000
const CELL = 'cell '

/** What two spellings of a town have in common. */
const whole = (town: string): string => foldText(town).split(' ').map(word => IN_FULL[word] ?? word).join('')

/** `Ft. Gibson` says less than `Fort Gibson`; `St.` is how people write it. */
const isShortened = (town: string): boolean => foldText(town).split(' ').some(word => word in IN_FULL && word !== 'st' && word !== 'ste')

/** `Lasalle` and `Ofallon`, as a register's capitals end up: the post tells whether the town is `La Salle`. */
const GLUED_ARTICLE = /^(De|Du|La|Le|O)([a-z].*)/

/**
 * The better way to write a town first: with its words in full, `McFarland` and not `Mc Farland`, `De Soto` or `DeSoto`
 * and not `Desoto` where the post has it in two words, then as most of its addresses have it, else as the post does.
 */
function byWriting(addresses: (town: string) => number, posts: ReadonlySet<string>): (a: string, b: string) => number {
  const isGlued = (town: string): boolean => posts.has(foldText(town.replace(GLUED_ARTICLE, '$1 $2'))) && GLUED_ARTICLE.test(town)
  return (a, b) => Number(isShortened(a)) - Number(isShortened(b))
    || Number(/^mc /i.test(a)) - Number(/^mc /i.test(b))
    || Number(isGlued(a)) - Number(isGlued(b))
    || addresses(b) - addresses(a) || Number(posts.has(foldText(b))) - Number(posts.has(foldText(a))) || (a < b ? -1 : 1)
}

/** Whether one of `places` within `metres` of a point is called so. */
export function placesNear(places: Iterable<Pick<GeoNamesPlace, 'name' | 'lat' | 'lng'>>): IsPlace {
  const byName = Map.groupBy(places, ({ name }) => foldText(name))
  return (name, lat, lng, metres = NEAR_M) => (byName.get(foldText(name)) ?? []).some(place => haversineMeters({ lat, lng }, { lat: place.lat, lng: place.lng }) <= metres)
}

/** Every town by the ZIP codes and by the stretches of ground it is written in, `rows` a FROM clause with a `post_town` column. */
export function writtenTownsSql(rows: string): string {
  return `WITH named AS (SELECT coalesce(region, '') AS region, left(trim(postcode), 5) AS zip, unnest(list_distinct([locality, postal_city])) AS town, post_town, lat, lon FROM ${rows}),
  coded AS (SELECT region, zip AS code, town, post_town, lat, lon FROM named WHERE length(zip) = 5
    UNION ALL SELECT region, '${CELL}' || round(lat * 10)::INTEGER || ' ' || round(lon * 10)::INTEGER, town, NULL, lat, lon FROM named)
  SELECT region, code, town, count(*)::INTEGER AS addresses, any_value(post_town ORDER BY post_town) AS post, round(avg(lat), 2) AS lat, round(avg(lon), 2) AS lng
  FROM coded WHERE town IS NOT NULL
  GROUP BY region, code, town ORDER BY region, code, town`
}

/** How many of the streets under the first name of each pair in the `pairs` file its second one has too. */
export function commonStreetsSql(rows: string, pairs: string): string {
  return `WITH pair AS (SELECT * FROM read_json(${quoteSql(pairs)}, format = 'newline_delimited', columns = {region: 'VARCHAR', a: 'VARCHAR', b: 'VARCHAR'})),
  written AS (SELECT coalesce(region, '') AS region, unnest(list_distinct([locality, postal_city])) AS town, lower(street) AS street FROM ${rows} WHERE street IS NOT NULL),
  named AS (SELECT DISTINCT region, town, street FROM written WHERE town IN (SELECT a FROM pair UNION SELECT b FROM pair))
  SELECT p.region, p.a, p.b, count(*)::INTEGER AS streets, count(o.street)::INTEGER AS common
  FROM pair p JOIN named n ON n.region = p.region AND n.town = p.a LEFT JOIN named o ON o.region = p.region AND o.town = p.b AND o.street = n.street
  GROUP BY p.region, p.a, p.b ORDER BY p.region, p.a, p.b`
}

/**
 * The spellings to replace. `isPlace` says whether a place near a point is called so, and `share`
 * which part of the first town's streets the second has, for the pairs of `alike`.
 */
export async function townSpellings(rows: readonly WrittenTown[], isPlace: (name: string, lat: number, lng: number) => boolean, share: (alike: AlikeTowns[]) => Promise<ReadonlyMap<string, number>>): Promise<TownSpelling[]> {
  const spellings: TownSpelling[] = []
  const alike: Array<AlikeTowns & { to: string }> = []
  for (const [region, all] of Map.groupBy(rows, row => row.region)) {
    const addresses = new Map<string, number>()
    const cells = all.filter(row => row.code.startsWith(CELL))
    // Each address is in one cell, and not each in a ZIP code.
    for (const { town, addresses: n } of cells.length ? cells : all) addresses.set(town, (addresses.get(town) ?? 0) + n)
    const count = (town: string): number => addresses.get(town) ?? 0
    const posts = [...new Set(all.flatMap(({ post }) => post ? [post] : []))]
    const better = byWriting(count, new Set(posts.map(foldText)))
    const next = new Map<string, string>()
    const best = (town: string): string => next.has(town) ? best(next.get(town)!) : town
    const codes = [...Map.groupBy(all, row => row.code).values()]

    for (const code of codes) {
      for (const [name, same] of Map.groupBy(code, row => whole(row.town))) {
        const ofCode = code.flatMap(({ post }) => post && whole(post) === name ? [post] : [])
        const [first, ...others] = [...new Set([...same.map(row => row.town), ...ofCode].map(best))].sort(better)
        for (const other of others) next.set(other, first!)
      }
    }

    const ofPost = new Set(posts.map(whole))
    for (const [town, where] of Map.groupBy(all.filter(row => /[/,]/.test(row.town)), row => row.town)) {
      const parts = town.split(/[/,]/).map(part => part.trim()).filter(part => foldText(part))
      const there = [...where].sort((a, b) => b.addresses - a.addresses || (a.code < b.code ? -1 : 1))
      const post = there.flatMap(row => row.post && parts.some(part => whole(part) === whole(row.post!)) ? [row.post] : [])[0]
      const one = post ?? (town.includes('/') ? parts.find(part => there.some(row => isPlace(part, row.lat, row.lng))) : undefined)
      if (one && best(one) !== town)
        next.set(town, best(one))
    }
    for (const code of codes) {
      const post = code.find(row => row.post)?.post
      const owns = post
        ? code.filter(row => whole(row.town) === whole(post)).map(row => best(row.town)).sort(better).slice(0, 1)
        : code[0]!.code.startsWith(CELL) ? [...new Set(code.filter(row => ofPost.has(whole(row.town)) && isPlace(row.town, row.lat, row.lng)).map(row => best(row.town)))] : []
      for (const own of owns) {
        const rights = post ? [foldText(own), foldText(post)] : [foldText(own)]
        const total = code.filter(row => best(row.town) === own).reduce((sum, row) => sum + row.addresses, 0)
        for (const { town, addresses: n, lat, lng } of code) {
          const name = foldText(town)
          if (next.has(town) || ofPost.has(whole(town)) || name.length < LEAST_LETTERS || /\d/.test(name) || !rights.some(right => name[0] === right[0] && editDistance(name, right, 1) === 1) || isPlace(town, lat, lng))
            continue
          if (n <= SLIP_SHARE * total)
            next.set(town, own)
          else if (!alike.some(pair => pair.region === region && pair.a === town && pair.b === own))
            alike.push({ region, a: town, b: own, to: own })
        }
      }
    }
    for (const written of next.keys()) {
      // Ids don't tell `Lasalle` from `LaSalle`, but people see it.
      if (foldText(written) !== foldText(best(written)) || GLUED_ARTICLE.test(written))
        spellings.push({ region, written, town: best(written) })
    }
  }
  if (alike.length) {
    const shares = await share(alike.map(({ region, a, b }) => ({ region, a, b })))
    const known = new Set(spellings.map(({ region, written }) => `${region}|${written}`))
    for (const { region, a, b, to } of alike) {
      if ((shares.get(`${region}|${a}|${b}`) ?? 0) >= COMMON_STREETS && !known.has(`${region}|${a}`)) {
        known.add(`${region}|${a}`)
        spellings.push({ region, written: a, town: to })
      }
    }
  }
  return spellings.sort((a, b) => a.region < b.region ? -1 : a.region > b.region ? 1 : a.written < b.written ? -1 : 1)
}

/** `rows` (a FROM clause) with the towns of the `spellings` file in their better spelling. The one a row had stays as its postal city, unless that is another town. */
export function respelledTownsSql(rows: string, spellings: string): string {
  const file = `read_parquet(${quoteSql(spellings)})`
  const town = 'coalesce(l.town, s.locality, p.town)'
  return `(SELECT s.* REPLACE (${town} AS locality, CASE WHEN p.town = ${town} THEN s.postal_city WHEN coalesce(s.postal_city, l.town) = l.town THEN s.locality ELSE coalesce(p.town, s.postal_city) END AS postal_city) FROM ${rows} s
    LEFT JOIN ${file} l ON l.region = coalesce(s.region, '') AND l.written = s.locality
    LEFT JOIN ${file} p ON p.region = coalesce(s.region, '') AND p.written = s.postal_city)`
}

/** The DuckDB statement that writes the `postTowns` file with the towns of the `spellings` file in their better spelling. */
export function respelledPostTownsSql(postTowns: string, spellings: string, out: string): string {
  return `COPY (SELECT p.* REPLACE (coalesce(l.town, p.town) AS town) FROM read_parquet(${quoteSql(postTowns)}) p
    LEFT JOIN read_parquet(${quoteSql(spellings)}) l ON l.region = coalesce(p.region, '') AND l.written = p.town ORDER BY p.postcode) TO ${quoteSql(out)} (FORMAT parquet)`
}
