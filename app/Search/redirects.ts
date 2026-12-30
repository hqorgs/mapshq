/**
 * Id redirects between releases (#58): what an id from an older release
 * means in this one, for ids this release no longer serves.
 *
 * Built by comparing a release with the one before it. A street, place or
 * postcode document whose id is gone has one of three stories:
 *
 * - it merged into another document: same kind, country, folded name and first
 *   locality, within `MERGE_RADIUS_METERS`; the nearest wins;
 * - it is a street whose town or name was corrected, which changes its id, a
 *   hash of both (#289). The successor is then the street that covers the
 *   place where the old one was and is called what it was, or is still known
 *   by that name, whatever its town. One that only shares another name must
 *   also cover the same ground (`RENAMED_OVERLAP`), as streets that cross do
 *   share those;
 * - it is a street a source used to write in another way (#307): the same words
 *   in another order (`calle robles de los`, `calle de los robles`), or with words
 *   before the name that did not belong to it (`puerto manacor`, `manacor`), on
 *   the same ground;
 * - it is a street whose name says the same in other letters (#376): a short form written
 *   out (`landng ne`, `landing ne`), a type said twice, the letters of a district or a
 *   flat behind it, an American register's label (`camping loop road site f30`, #436). Or one of the very same name that shares its ground, though the old
 *   one's middle lies outside;
 * - it was removed.
 *
 * All but the last redirect to the successor's id; removals are tombstones. Rows from the previous
 * release's table are carried forward and their chains resolved, so an id
 * from any earlier release resolves in one lookup, and an id that comes back
 * is dropped from the table. A tombstone is kept for the grace period
 * (`config.mapshq.ids.tombstoneDays`), so a removed id answers 410 for that
 * long and 404 after; a merge redirect is kept for good.
 *
 * Address ids need no rows of their own: an address id is a street id plus a
 * house number, so it follows its street and keeps its number (#54 resolves
 * the number on the successor street).
 *
 * The table ships in the release directory as `redirects.sqlite`:
 * `redirect (id INTEGER PRIMARY KEY, successor INTEGER, since TEXT)`,
 * `successor` NULL for a tombstone and `since` the date the id left the data. Ids are uint64 and stored as signed 64-bit integers the
 * way the Tier 2 store keys streets.
 */

import type { LatLng, StreetDocument } from './StreetIndex'
import { Database } from 'bun:sqlite'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { foldText } from './normalize'
import { haversineMeters } from './StreetIndex'

export const REDIRECTS_FILE = 'redirects.sqlite'

/** How far a merged document's successor may be: the distance at which clustering splits a street (#34). */
export const MERGE_RADIUS_METERS = 1500

/** How far outside a street's box the old street's place may lie: positions move a little between releases. */
export const SAME_PLACE_METERS = 60

/** The share of ground (intersection over union of the two boxes) a street that only shares another name must have in common. */
export const RENAMED_OVERLAP = 0.5

/** What an old id became: its successor, or `null` when it was removed, and the date it left the data (YYYY-MM-DD). */
export interface RedirectRow {
  successor: string | null
  since: string
}

/** Old id to what it became. */
export type RedirectMap = Map<string, RedirectRow>

export interface RedirectOptions {
  /** The new release's date, YYYY-MM-DD; ids leaving the data now get it as `since`. */
  today: string
  /** Tombstones older than this are dropped. */
  tombstoneDays: number
}

/** Of the streets one country had in the older release: ids still served, ids that lead to another, ids that lead nowhere. */
export interface StreetIdCounts { kept: number, moved: number, gone: number }

export interface RedirectCounts {
  /** Ids of the older release this one still serves. */
  kept: number
  /** Ids of the older release that lead to another document. */
  moved: number
  /** Of those, the streets found by their place, because their town or name was corrected (#289). */
  corrected: number
  /** Ids of the older release with no successor. */
  gone: number
  /** Rows carried from the older release's own table. */
  carried: number
  /** Tombstones dropped for being older than the grace period. */
  expired: number
  /** Rows in the new table. */
  rows: number
  /** What became of the older release's streets, by country. */
  countries: Record<string, StreetIdCounts>
}

/** The identity two documents share when one merged into the other. */
export function successorKey(doc: Pick<StreetDocument, 'kind' | 'country' | 'name' | 'locality'>): string {
  return [doc.kind, doc.country.toUpperCase(), foldText(doc.name), foldText(doc.locality[0] ?? '')].join('\u0000')
}

type SuccessorDocument = Pick<StreetDocument, 'id' | 'kind' | 'country' | 'name' | 'name_alt' | 'locality' | 'location' | 'bbox'>
type Box = readonly [number, number, number, number]
interface Dropped { id: string, kind: StreetDocument['kind'], country: string, key: string, location: LatLng, box: Box, names: string[] }
/** The share of the smaller of two boxes that two streets of the very same name must have in common to be one (#376). */
export const SAME_NAME_OVERLAP = 0.25

/** The share of an old street's ground, or of the new one's, that is enough when its name says the same but is not the same. */
const INSIDE_OVERLAP = 0.8

interface StandIn { id: string, location: LatLng, box: Box, name: string }

const METERS_PER_DEGREE = 111_320

/** The box a document covers, `meters` larger on every side; around its position alone when it has none. */
function boxOf(doc: Pick<StreetDocument, 'location' | 'bbox'>, meters: number): Box {
  const { lat, lng } = doc.location
  const [west, south, east, north] = doc.bbox ?? [lng, lat, lng, lat]
  const dLat = meters / METERS_PER_DEGREE
  const dLng = dLat / Math.max(0.05, Math.cos(lat * Math.PI / 180))
  return [west - dLng, south - dLat, east + dLng, north + dLat]
}

const contains = (box: Box, p: LatLng): boolean => p.lng >= box[0] && p.lng <= box[2] && p.lat >= box[1] && p.lat <= box[3]

/** Intersection over union. */
function overlap(a: Box, b: Box): number {
  const width = Math.min(a[2], b[2]) - Math.max(a[0], b[0])
  const height = Math.min(a[3], b[3]) - Math.max(a[1], b[1])
  if (width <= 0 || height <= 0)
    return 0
  const area = (box: Box): number => (box[2] - box[0]) * (box[3] - box[1])
  return width * height / (area(a) + area(b) - width * height)
}

/** The ground two boxes share, as a part of the smaller one. */
function sharedGround(a: Box, b: Box): number {
  const width = Math.min(a[2], b[2]) - Math.max(a[0], b[0])
  const height = Math.min(a[3], b[3]) - Math.max(a[1], b[1])
  if (width <= 0 || height <= 0)
    return 0
  const area = (box: Box): number => (box[2] - box[0]) * (box[3] - box[1])
  return width * height / Math.min(area(a), area(b))
}

/** Grid cells about 2 km high, so a street is compared with those near it and not with every one of its name. */
const CELL_DEGREES = 0.02
/** A box over more cells than this is not a street anybody could tell by its place. */
const MAX_CELLS = 10_000
const cellOf = (degrees: number): number => Math.floor(degrees / CELL_DEGREES)

/**
 * Finds what became of the documents a release dropped. Tell it all of them
 * first (`drop`), then show it the new release (`offer`): it keeps only the
 * documents one of them may lead to, 1 to 12% of a release instead of all.
 */
class SuccessorSearch {
  private readonly dropped: Dropped[] = []
  private readonly mergeKeys = new Set<string>()
  private readonly nameKeys = new Set<string>()
  private readonly placeKeys = new Set<string>()
  private readonly byMergeKey = new Map<string, Array<{ id: string, location: LatLng }>>()
  private readonly byPlace = new Map<string, StandIn[]>()

  drop(doc: SuccessorDocument): void {
    const key = successorKey(doc)
    this.mergeKeys.add(key)
    // Only streets are told by their place: a town that is gone lies inside others.
    const names = doc.kind === 'street' ? this.names(doc) : []
    for (const name of names) {
      this.nameKeys.add(name)
      this.placeKeys.add(`${name}\u0000${cellOf(doc.location.lng)}:${cellOf(doc.location.lat)}`)
    }
    this.dropped.push({ id: doc.id, kind: doc.kind, country: doc.country, key, location: doc.location, box: boxOf(doc, SAME_PLACE_METERS), names })
  }

  get size(): number {
    return this.dropped.length
  }

  offer(doc: SuccessorDocument): void {
    const key = successorKey(doc)
    if (this.mergeKeys.has(key))
      push(this.byMergeKey, key, { id: doc.id, location: doc.location })
    if (doc.kind !== 'street')
      return
    const names = this.names(doc).filter(name => this.nameKeys.has(name))
    if (!names.length)
      return
    const box = boxOf(doc, SAME_PLACE_METERS)
    const [west, south, east, north] = box.map(cellOf) as [number, number, number, number]
    if ((east - west + 1) * (north - south + 1) > MAX_CELLS)
      return
    const standIn: StandIn = { id: doc.id, location: doc.location, box, name: this.names(doc)[0]! }
    for (const name of names) {
      for (let x = west; x <= east; x++) {
        for (let y = south; y <= north; y++) {
          const place = `${name}\u0000${x}:${y}`
          if (this.placeKeys.has(place))
            push(this.byPlace, place, standIn)
        }
      }
    }
  }

  /** Each dropped document with its successor, and whether that was found by its place. */
  * results(): Generator<{ doc: Dropped, successor: string | null, corrected: boolean }> {
    for (const doc of this.dropped) {
      const merged = nearest(doc.location, this.byMergeKey.get(doc.key) ?? [], MERGE_RADIUS_METERS)
      const successor = merged ?? this.samePlace(doc)
      yield { doc, successor, corrected: merged === null && successor !== null }
    }
  }

  private samePlace(doc: Dropped): string | null {
    const cell = `${cellOf(doc.location.lng)}:${cellOf(doc.location.lat)}`
    const own = doc.names[0]
    const found = new Map<string, { id: string, trust: number, shared: number }>()
    for (const name of doc.names) {
      for (const standIn of this.byPlace.get(`${name}\u0000${cell}`) ?? []) {
        if (found.has(standIn.id) || !contains(standIn.box, doc.location))
          continue
        // Called what this one was, or still known by it, or only sharing a name with it, as streets that cross can.
        const trust = standIn.name === own ? 2 : name === own ? 1 : 0
        const shared = overlap(standIn.box, doc.box)
        if (trust > 0 || shared >= RENAMED_OVERLAP)
          found.set(standIn.id, { id: standIn.id, trust, shared })
      }
    }
    const ranked = [...found.values()].sort((a, b) => b.trust - a.trust || b.shared - a.shared || (a.id < b.id ? -1 : 1))
    return ranked[0]?.id ?? null
  }

  /** Every name of a street within its country, its own first. */
  private names(doc: SuccessorDocument): string[] {
    const country = doc.country.toUpperCase()
    return [...new Set([doc.name, ...doc.name_alt ?? []].map(foldText).filter(Boolean))].map(name => `${country}\u0000${name}`)
  }
}

/** How many words before a street's name may turn out not to belong to it: `aldea alameda`, `puerto d en`. */
const MAX_LEADING_WORDS = 3

/** The words of a folded name in an order of their own, so two orders of them are one key. */
const bagOf = (words: readonly string[]): string => [...words].sort().join(' ')

const DIRECTIONS: Readonly<Record<string, string>> = {
  n: 'n', s: 's', e: 'e', w: 'w', ne: 'ne', nw: 'nw', se: 'se', sw: 'sw', north: 'n', south: 's', east: 'e', west: 'w',
  northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw', nord: 'n', sud: 's', est: 'e', ouest: 'w',
}
const UNIT_WORDS = new Set(['apt', 'apartment', 'unit', 'ste', 'suite', 'bldg', 'building', 'spc', 'space', 'trlr', 'rm', 'room', 'lot'])
/** The types a flat's bare number follows in a US register: `Buchanan Rd #228`. */
const FLAT_AFTER = /^(?:street|st|avenue|ave|av|road|rd|drive|dr|lane|ln|way|wy|court|ct|circle|cir|place|pl|boulevard|blvd|bl|parkway|pkwy|terrace|ter)$/
/** The unit an American register wrote before the street: `apt rollins road` (#428), `block luna road` (#430). */
const AMERICAN_UNIT_BEFORE = /^(?:apt|ste|suite|rm|trlr|lot|unit|bldg|block) (?=\S+ \S)/
/** What one wrote behind a street and no street is called (#436): `camping loop road site f30`, `munson hwy acc 13`. */
const AMERICAN_LABEL = /^(?:(?:site|cnd|sp|acc|wc|hangar|camper|house|poolhouse|office|lift station)(?: \S+){1,2}|rear|garag|laundry(?: room)?|hangar|office|lift station|cell tower|shop|trailer|barn|meter|pm)$/
/** Roads whose number is their name: `County Road 228`. */
const NUMBERED_ROAD = /^(?:county|co|cr|state|us|fs|farm|private|township|twp|old|reservation|indian|bia)$/
/** `Forest Road 8` and Texas's `Ranch Road 12` too, but `Lake Forest Rd #8` is a flat on Lake Forest Road. */
const NUMBERED_FIRST = /^(?:national )?(?:forest|ranch) /
const isNumberedRoad = (words: readonly string[]): boolean => words.some(word => NUMBERED_ROAD.test(word)) || NUMBERED_FIRST.test(words.filter(word => !(word in DIRECTIONS)).join(' '))

const MEXICAN_KIND_TWICE = /^(?:(calle) c|(cerrada) cda|(prolongacion) prol|(circuito) cto)(?= .)/
/** `otro ctra a chicoasen`, `calle po de las palmas`: a kind before the street's own, in the short forms names are kept in. */
const MEXICAN_KIND_BEFORE = /^(?:otro (?=\S+ .)|calle (?=(?:ctra|ave|po|cno|priv|cjon|cerrada|prolongacion|circuito|retorno|libramiento|autopista) .))/
/** A word of letters with a zero among them; not `10a` or `20`. */
const ZERO_IN_WORD = /(?<![a-z\d])(?=[a-z0]*[a-z]{2})[a-z0]+(?![a-z\d])/g

/** `landng` for `landing`, `hts` for `heights`: the same first letter, and the rest in order. */
function shortens(short: string, long: string): boolean {
  if (short.length < 2 || short.length >= long.length || short[0] !== long[0] || /\d/.test(long))
    return false
  let at = 0
  for (const letter of long) {
    if (letter === short[at])
      at++
  }
  return at === short.length
}

/**
 * Whether two folded names of the streets on one piece of ground say the same (#376). `part`: they do, but the old one was a
 * flat or suite on the other, or what lay in one district. Numbers, directions and the words of the name itself must be equal; only the type, the last
 * word but for a direction, may be a short form.
 */
export function saysTheSame(old: string, now: string, country: string): 'same' | 'part' | null {
  // Mexico's register said a kind twice (`calle c 37`, `calle po de las palmas`) and typed zeros for the letter (`amap0la`, #418).
  if (country === 'US' && AMERICAN_UNIT_BEFORE.test(old) && saysTheSame(old.replace(AMERICAN_UNIT_BEFORE, ''), now, country))
    return 'part'
  const read = country === 'MX' ? old.replace(MEXICAN_KIND_BEFORE, '').replace(MEXICAN_KIND_TWICE, '$1$2$3$4').replace(ZERO_IN_WORD, word => word.replaceAll('0', 'o')) : old
  // Canada's `16 hwy w` is `highway 16 w` now.
  const was = read.replace(/^(\d+[a-z]?) (hwy|highway|rte|route)(?= |$)/, '$2 $1').replace(/ frrte$/, ' fire route').split(' ')
  const is = now.split(' ')
  const typeAt = is.length - (is.length > 2 && is.at(-1)! in DIRECTIONS ? 2 : 1)
  const numbered = /^\d/.test(is[1] ?? '') && /^(?:highway|route)$/.test(is[0]!)
  const equal = (a: string, b: string, at: number): boolean => a === b
    || (numbered && at === 0 && shortens(a, b))
    || (a in DIRECTIONS && DIRECTIONS[a] === DIRECTIONS[b])
    || (at === typeAt && at > 0 && !(a in DIRECTIONS) && !(b in DIRECTIONS) && (shortens(a, b) || shortens(b, a)))
  let i = 0
  let j = 0
  while (i < was.length) {
    if (j < is.length && equal(was[i]!, is[j]!, j)) {
      i++
      j++
    }
    // The same word once more, or its short form beside it: `presley dr drive`, `east e garnet ave avenue`.
    else if (j > 0 && !/\d/.test(was[i]!) && equal(was[i]!, is[j - 1]!, j - 1)) {
      i++
    }
    else {
      break
    }
  }
  if (j < is.length)
    return null
  const rest = was.slice(i)
  if (!rest.length)
    return 'same'
  if (is.length > 1 && rest.length <= 3 && UNIT_WORDS.has(rest[0]!))
    return 'part'
  if (country === 'US' && is.length > 1 && AMERICAN_LABEL.test(rest.join(' ')) && (FLAT_AFTER.test(is.at(-1)!) || is.at(-1)! in DIRECTIONS || /^(?:hwy|highway|\d+)$/.test(is.at(-1)!)))
    return 'part'
  if (country === 'US' && rest.length === 1 && is.length > 1 && /^[a-z]?\d+[a-z]?$/.test(rest[0]!) && FLAT_AFTER.test(is.at(-1)!) && !isNumberedRoad(is))
    return 'part'
  // `sw egret cir cir sw`: the direction is there already.
  if (rest.length === 1 && rest[0]! in DIRECTIONS)
    return DIRECTIONS[rest[0]!] === DIRECTIONS[is[0]!] ? 'same' : null
  // In North America a last `Ct` or `Pl` is a street of its own.
  return rest.length === 1 && now.length >= 5 && /^[a-z]{2}$/.test(rest[0]!) && !['US', 'CA'].includes(country) ? 'part' : null
}

interface Alike { doc: Dropped, country: string, name: string, best: { id: string, exact: boolean, shared: number } | null }

/** Compares the streets left over with every street on their ground, and keeps the best of each. */
class AlikeSearch {
  private readonly byCell = new Map<string, Alike[]>()
  private readonly byId = new Map<string, Alike>()

  drop(doc: Dropped): void {
    const [country, name] = doc.names[0]!.split('\u0000') as [string, string]
    const alike: Alike = { doc, country, name, best: null }
    this.byId.set(doc.id, alike)
    const [west, south, east, north] = doc.box.map(cellOf) as [number, number, number, number]
    if ((east - west + 1) * (north - south + 1) > MAX_CELLS)
      return
    for (let x = west; x <= east; x++) {
      for (let y = south; y <= north; y++)
        push(this.byCell, `${x}:${y}`, alike)
    }
  }

  offer(doc: SuccessorDocument, box: Box, cells: Box): void {
    let near: Set<Alike> | null = null
    for (let x = cells[0]; x <= cells[2]; x++) {
      for (let y = cells[1]; y <= cells[3]; y++) {
        for (const alike of this.byCell.get(`${x}:${y}`) ?? []) (near ??= new Set()).add(alike)
      }
    }
    if (!near)
      return
    const country = doc.country.toUpperCase()
    let names: string[] | null = null
    for (const alike of near) {
      const ground = alike.country === country ? sharedGround(box, alike.doc.box) : 0
      if (ground === 0)
        continue
      names ??= [...new Set([doc.name, ...doc.name_alt ?? []].map(foldText).filter(Boolean))]
      const shared = overlap(box, alike.doc.box)
      const exact = names[0] === alike.name && ground >= SAME_NAME_OVERLAP
      if (!exact) {
        // Its other names too: Canada's `Monks Passage` is kept as `monks pass` with the full one beside it.
        const says = names.map(name => saysTheSame(alike.name, name, country)).find(found => found !== null)
        // One that is part of a longer street now lies inside it.
        const inside = contains(box, alike.doc.location) && (says === 'part' || ground >= INSIDE_OVERLAP)
        if (!says || (!inside && shared < RENAMED_OVERLAP))
          continue
      }
      const { best } = alike
      if (!best || (exact === best.exact ? shared > best.shared || (shared === best.shared && doc.id < best.id) : exact))
        alike.best = { id: doc.id, exact, shared }
    }
  }

  find(id: string): string | null {
    return this.byId.get(id)?.best?.id ?? null
  }
}

/** What Navarre's register wrote between the two names of a street: `calle karrika rochapea arrotxapea` (#418). */
const BASQUE_KIND = /(?:^| )(?:karrika|kalea?|kalexka|zeharkalea|etorbidea|errepidea|ibilbidea|parkea|pasealekua|enparantza|plaza)(?: |$)/

/** Not the ones of one letter: `calle a` and `calle e` of an estate are two streets. */
const SPANISH_SMALL_WORDS = new Set(['as', 'da', 'das', 'de', 'del', 'do', 'dos', 'el', 'els', 'la', 'las', 'les', 'los', 'os'])

/** Spain's `cabuea es` for `cabuenes`: an ñ in the wrong encoding, folded, is an `a` and a space before a vowel. At most two. */
function withEnye(name: string): string[] {
  const at = [...name.matchAll(/a (?=[aeiou])/g)].map(match => match.index).slice(0, 4)
  const put = (text: string, index: number): string => `${text.slice(0, index)}n${text.slice(index + 2)}`
  // The later one first, so the place of the other stays what it was.
  return at.flatMap((first, i) => [put(name, first), ...at.slice(i + 1).map(second => put(put(name, second), first))])
}

/**
 * What a name of an older release may be in the words of today, where a register
 * or our reading of it wrote more than the street, or something else (#418):
 *
 * - Spain: the parish behind a hamlet (`lugar chao o pq dornas`), `puerto 8437`
 *   for the Balearic `carrer 8437`, a kind in two words, an ñ read wrongly.
 * - Germany: the houses a part of a street has (`hamel str 22 68`), and Cologne's `wss`.
 * - France: the postcode and town once more (`rue pasteur 50170 pontorson`).
 * - Belgium: the district of Charleroi or Kruisem.
 */
function formerReadings(name: string, country: string): string[] {
  const readings: string[] = []
  switch (country) {
    case 'ES':
      readings.push(
        name.replace(/ pq (?=.)/, ' '),
        name.replace(/^puerto (?=.)/, 'calle '),
        name.replace(/^(?:(calleja) cjon|(pasaje) pasadizo|(rincon) rinconada) (?=.)/, '$1$2$3 '),
        name.replace(/^diseminados (?=diseminado$)/, ''),
        ...withEnye(name),
      )
      break
    case 'DE':
      // `strasse 5` is that street's name.
      readings.push(name.replace(/^((?!(?:str|strasse|weg|platz|pl|gasse|allee|haus|block) \d)\S.{3,}?)(?: hs nr)?(?: \d{1,3}[a-z]?)+$/, '$1'), name.replace(/ wss$/, ''))
      break
    case 'FR':
      readings.push(name.replace(/(?<=\S \S.*) \d{5} \D+$/, ''), name.replace(/(?<=\S \S.*) (?:abd|psb|metrique|ramifiee?)$/, ''))
      break
    // Labels of the registers, and short forms now written out (#477).
    case 'US':
      readings.push(name.replace(/ (?:part|row|\dm|null|fi|cp|wc \d+)$/, ''), name.replace(/^(?:null (?=\S+ \S)|(?:vz|rs) (?=county (?:rd|road) \d))/, ''), name.replace(/^(?:vz|rs) (?:(?:county|counrt|co) (?:rd|road) ?|cr )?(?=\d)/, 'county rd '), name.replace(/ exd$/, ' extended'), name.replace(/ exn$/, ' extension'), name.replace(/ spr$/, ' spur'), name.replace(/^((?:[nsew] )?)cll /, '$1calle '))
      break
    case 'CA':
      readings.push(name.replace(/ exten$/, ' extension'))
      break
    case 'BE':
      readings.push(name.replace(/(?<=\S \S.*) (?:rte|kru)$/, ''))
      break
  }
  return readings.filter(reading => reading !== name)
}

/** One key for `laferte` and `la ferte`, `kiers bridge` and `kier s bridge`; none for a short name or one with a number. */
const joined = (name: string): string[] => name.length >= 7 && name.includes(' ') && !/\d/.test(name) ? [`=${name.replaceAll(' ', '')}`] : /^[a-z]{7,}$/.test(name) ? [`=${name}`] : []

/** One key for `calle torre` and `calle de la torre`, in the two countries whose registers leave the small words out. */
function withoutSmallWords(name: string, country: string): string[] {
  if (country !== 'ES' && country !== 'PT')
    return []
  const words = name.split(' ').filter(word => !SPANISH_SMALL_WORDS.has(word))
  return words.length > 1 ? [`~${bagOf(words)}`] : []
}

/** A way to say a dropped street's name. `whole`: it leaves nothing of the name out, so the place needs no more proof. */
interface Key { bag: string, whole: boolean }

/**
 * Finds the streets `SuccessorSearch` did not: those a source used to write in
 * another way. Its keys are many, so it is only told of the streets left over.
 */
class RewordedSearch {
  private readonly dropped: Array<{ doc: Dropped, keys: Key[] }> = []
  private readonly bags = new Set<string>()
  private readonly byPlace = new Map<string, Array<{ id: string, box: Box }>>()
  private readonly alike = new AlikeSearch()

  drop(doc: Dropped): void {
    this.alike.drop(doc)
    const [country, name] = doc.names[0]!.split('\u0000') as [string, string]
    const words = name.split(' ')
    const keys = [
      ...[name, ...formerReadings(name, country)].flatMap(reading => [bagOf(reading.split(' ')), ...joined(reading), ...withoutSmallWords(reading, country)]).map(bag => ({ bag, whole: true })),
      ...words.slice(1, MAX_LEADING_WORDS + 1).map((_, leading) => ({ bag: bagOf(words.slice(leading + 1)), whole: false })),
    ].map(({ bag, whole }) => ({ bag: `${country}\u0000${bag}`, whole }))
    for (const { bag } of keys) {
      this.bags.add(bag)
      this.byPlace.set(this.placeKey(bag, cellOf(doc.location.lng), cellOf(doc.location.lat)), [])
    }
    this.dropped.push({ doc, keys })
  }

  get size(): number {
    return this.dropped.length
  }

  offer(doc: SuccessorDocument): void {
    if (doc.kind !== 'street')
      return
    const box = boxOf(doc, SAME_PLACE_METERS)
    const [west, south, east, north] = box.map(cellOf) as [number, number, number, number]
    if ((east - west + 1) * (north - south + 1) > MAX_CELLS)
      return
    this.alike.offer(doc, box, [west, south, east, north])
    const country = doc.country.toUpperCase()
    const names = [doc.name, ...doc.name_alt ?? []].map(foldText)
    const said = names.flatMap(name => [bagOf(name.split(' ')), ...joined(name), ...withoutSmallWords(name, country)])
    // The Spanish name and the Basque one beside it are the two of one old name.
    if (country === 'ES')
      said.push(...names.slice(1).filter(name => BASQUE_KIND.test(name)).map(name => bagOf(`${names[0]} ${name}`.split(' '))))
    const bags = [...new Set(said.map(bag => `${country}\u0000${bag}`))].filter(bag => this.bags.has(bag))
    for (const bag of bags) {
      for (let x = west; x <= east; x++) {
        for (let y = south; y <= north; y++)
          this.byPlace.get(this.placeKey(bag, x, y))?.push({ id: doc.id, box })
      }
    }
  }

  * results(): Generator<{ doc: Dropped, successor: string | null }> {
    for (const { doc, keys } of this.dropped)
      yield { doc, successor: this.find(doc, keys) ?? this.alike.find(doc.id) }
  }

  /** The fewest words left out first, then the most ground in common. */
  private find(doc: Dropped, keys: readonly Key[]): string | null {
    for (const { bag, whole } of keys) {
      const found = (this.byPlace.get(this.placeKey(bag, cellOf(doc.location.lng), cellOf(doc.location.lat))) ?? [])
        .filter(({ box }) => contains(box, doc.location))
        .map(({ id, box }) => ({ id, shared: overlap(box, doc.box) }))
        // Fewer words say less, so the street must also be where the old one was.
        .filter(({ shared }) => whole || shared >= RENAMED_OVERLAP)
        .sort((a, b) => b.shared - a.shared || (a.id < b.id ? -1 : 1))
      if (found[0])
        return found[0].id
    }
    return null
  }

  private placeKey(bag: string, x: number, y: number): string {
    return `${bag}\u0000${x}:${y}`
  }
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key)
  if (list)
    list.push(value)
  else
    map.set(key, [value])
}

function nearest(origin: LatLng, candidates: ReadonlyArray<{ id: string, location: LatLng }>, radius: number): string | null {
  let best: string | null = null
  let bestMeters = radius
  for (const candidate of candidates) {
    const meters = haversineMeters(origin, candidate.location)
    if (meters <= bestMeters) {
      best = candidate.id
      bestMeters = meters
    }
  }
  return best
}

const DAY_MS = 86_400_000
const MAX_UINT64 = 18446744073709551615n

function parseUint64(id: string): bigint | null {
  if (!id || id.length > 20)
    return null
  for (let i = 0; i < id.length; i++) {
    const c = id.charCodeAt(i)
    if (c < 48 || c > 57)
      return null
  }
  if (id.length > 1 && id.charCodeAt(0) === 48)
    return null
  const n = BigInt(id)
  return n <= MAX_UINT64 ? n : null
}

/**
 * Compact set of document ids backed by a sorted `BigUint64Array` (8 B/id vs
 * ~120 B/id in a `Set<string>`), with a fallback `Set<string>` for non-uint64
 * test ids. Call `freeze()` after inserting all elements before querying.
 */
export class CompactIdSet {
  private buf = new BigUint64Array(1024)
  private count = 0
  private uniqueCount = 0
  private frozen = false
  private other: Set<string> | null = null

  add(id: string): void {
    const n = parseUint64(id)
    if (n === null) {
      (this.other ??= new Set()).add(id)
      return
    }
    if (this.count === this.buf.length) {
      const next = new BigUint64Array(this.buf.length * 2)
      next.set(this.buf)
      this.buf = next
    }
    this.buf[this.count++] = n
    this.frozen = false
  }

  freeze(): this {
    if (this.frozen)
      return this
    if (this.count > 1) {
      const slice = this.buf.subarray(0, this.count)
      slice.sort()
      // Deduplicate in place so `size` is exact.
      let write = 1
      let prev = slice[0]!
      for (let i = 1; i < this.count; i++) {
        const v = slice[i]!
        if (v !== prev) {
          slice[write++] = v
          prev = v
        }
      }
      this.uniqueCount = write
    }
    else {
      this.uniqueCount = this.count
    }
    this.frozen = true
    return this
  }

  get size(): number {
    if (!this.frozen)
      this.freeze()
    return this.uniqueCount + (this.other?.size ?? 0)
  }

  has(id: string): boolean {
    if (!this.frozen)
      this.freeze()
    const n = parseUint64(id)
    if (n === null)
      return this.other?.has(id) ?? false
    let lo = 0
    let hi = this.uniqueCount - 1
    const buf = this.buf
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1
      const v = buf[mid]!
      if (v === n)
        return true
      if (v < n)
        lo = mid + 1
      else
        hi = mid - 1
    }
    return false
  }

  * [Symbol.iterator](): Generator<string> {
    if (!this.frozen)
      this.freeze()
    for (let i = 0; i < this.uniqueCount; i++)
      yield this.buf[i]!.toString()
    if (this.other) {
      for (const id of this.other)
        yield id
    }
  }
}

function count(counts: RedirectCounts, doc: Pick<StreetDocument, 'kind' | 'country'>, what: keyof StreetIdCounts): void {
  counts[what]++
  if (doc.kind === 'street')
    (counts.countries[doc.country.toUpperCase()] ??= { kept: 0, moved: 0, gone: 0 })[what]++
}

/** Puts what `search` found into the table; returns the search for the streets it did not find. */
function record(search: SuccessorSearch, redirects: RedirectMap, counts: RedirectCounts, options: RedirectOptions): RewordedSearch {
  const left = new RewordedSearch()
  for (const { doc, successor, corrected } of search.results()) {
    if (successor === null && doc.names.length) {
      left.drop(doc)
      continue
    }
    redirects.set(doc.id, { successor, since: options.today })
    count(counts, doc, successor === null ? 'gone' : 'moved')
    if (corrected)
      counts.corrected++
  }
  return left
}

function recordReworded(search: RewordedSearch, redirects: RedirectMap, counts: RedirectCounts, options: RedirectOptions): void {
  for (const { doc, successor } of search.results()) {
    redirects.set(doc.id, { successor, since: options.today })
    count(counts, doc, successor === null ? 'gone' : 'moved')
    if (successor !== null)
      counts.corrected++
  }
}

function finalizeRedirects(
  redirects: RedirectMap,
  afterIds: { has: (id: string) => boolean },
  counts: RedirectCounts,
  options: RedirectOptions,
): { redirects: RedirectMap, counts: RedirectCounts } {
  const today = Date.parse(`${options.today}T00:00:00Z`)
  // Resolve chains to an id this release serves, or to a tombstone. A chain
  // that ends in a tombstone keeps the date the last feature left.
  const resolved: RedirectMap = new Map()
  for (const [id, first] of redirects) {
    let row = first
    const seen = new Set([id])
    while (row.successor !== null && !afterIds.has(row.successor)) {
      const next = redirects.get(row.successor)
      if (!next || seen.has(row.successor)) {
        row = { successor: null, since: row.since }
        break
      }
      seen.add(row.successor)
      row = next
    }
    resolved.set(id, { successor: row.successor, since: row.successor === null ? row.since : first.since })
  }
  // Forget tombstones past the grace period.
  const maxAgeMs = options.tombstoneDays * DAY_MS
  for (const [id, row] of resolved) {
    if (row.successor === null && today - Date.parse(`${row.since}T00:00:00Z`) > maxAgeMs) {
      resolved.delete(id)
      counts.expired++
    }
  }
  counts.rows = resolved.size
  return { redirects: resolved, counts }
}

/**
 * Redirect builder for large releases, which reads them instead of holding them: keeps only a compact sorted
 * `BigUint64Array` of `after` ids (~8 B/doc) and, of the documents, only the dropped
 * ones and those one of them may lead to (`SuccessorSearch`).
 */
export async function computeRedirectsTwoPass(
  readBefore: () => Iterable<StreetDocument> | AsyncIterable<StreetDocument>,
  readAfter: () => Iterable<StreetDocument> | AsyncIterable<StreetDocument>,
  previous: ReadonlyMap<string, RedirectRow>,
  options: RedirectOptions,
): Promise<{ redirects: RedirectMap, counts: RedirectCounts }> {
  const afterIds = new CompactIdSet()
  for await (const doc of readAfter())
    afterIds.add(doc.id)
  afterIds.freeze()

  const redirects: RedirectMap = new Map()
  const counts: RedirectCounts = { kept: 0, moved: 0, corrected: 0, gone: 0, carried: 0, expired: 0, rows: 0, countries: {} }
  for (const [id, row] of previous) {
    if (afterIds.has(id))
      continue
    redirects.set(id, row)
    counts.carried++
  }

  const search = new SuccessorSearch()
  for await (const doc of readBefore()) {
    if (afterIds.has(doc.id))
      count(counts, doc, 'kept')
    else
      search.drop(doc)
  }
  if (search.size > 0) {
    for await (const doc of readAfter())
      search.offer(doc)
  }
  const left = record(search, redirects, counts, options)
  if (left.size > 0) {
    for await (const doc of readAfter())
      left.offer(doc)
  }
  recordReworded(left, redirects, counts, options)

  return finalizeRedirects(redirects, afterIds, counts, options)
}

export function computeRedirects(
  before: Iterable<StreetDocument>,
  after: Iterable<StreetDocument>,
  previous: ReadonlyMap<string, RedirectRow>,
  options: RedirectOptions,
): { redirects: RedirectMap, counts: RedirectCounts } {
  const newer = [...after]
  const afterIds = new CompactIdSet()
  for (const doc of newer)
    afterIds.add(doc.id)
  afterIds.freeze()

  const redirects: RedirectMap = new Map()
  const counts: RedirectCounts = { kept: 0, moved: 0, corrected: 0, gone: 0, carried: 0, expired: 0, rows: 0, countries: {} }
  for (const [id, row] of previous) {
    if (afterIds.has(id))
      continue
    redirects.set(id, row)
    counts.carried++
  }
  const search = new SuccessorSearch()
  for (const doc of before) {
    if (afterIds.has(doc.id))
      count(counts, doc, 'kept')
    else
      search.drop(doc)
  }
  for (const doc of newer)
    search.offer(doc)
  const left = record(search, redirects, counts, options)
  for (const doc of newer)
    left.offer(doc)
  recordReworded(left, redirects, counts, options)

  return finalizeRedirects(redirects, afterIds, counts, options)
}

/** Write the table into `dir`, replacing any there. */
export function writeRedirects(dir: string, redirects: ReadonlyMap<string, RedirectRow>, meta: { release: string, previous: string, countries?: RedirectCounts['countries'] }): string {
  const file = join(dir, REDIRECTS_FILE)
  const partial = `${file}.partial`
  rmSync(partial, { force: true })
  const db = new Database(partial, { create: true, safeIntegers: true })
  try {
    db.run('PRAGMA journal_mode = OFF')
    db.run('CREATE TABLE redirect (id INTEGER PRIMARY KEY, successor INTEGER, since TEXT NOT NULL)')
    db.run('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID')
    const insert = db.prepare('INSERT INTO redirect (id, successor, since) VALUES (?, ?, ?)')
    const addMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
    db.transaction(() => {
      for (const [id, { successor, since }] of redirects) insert.run(BigInt.asIntN(64, BigInt(id)), successor === null ? null : BigInt.asIntN(64, BigInt(successor)), since)
      addMeta.run('release', meta.release)
      addMeta.run('previous', meta.previous)
      addMeta.run('rows', String(redirects.size))
      if (meta.countries)
        addMeta.run('countries', JSON.stringify(meta.countries))
    })()
    insert.finalize()
    addMeta.finalize()
  }
  finally {
    db.close()
  }
  renameSync(partial, file)
  return file
}

/** Every row of a release's table (build time: carrying rows forward, measuring stability). */
export function readRedirects(dir: string): RedirectMap {
  const file = join(dir, REDIRECTS_FILE)
  const redirects: RedirectMap = new Map()
  if (!existsSync(file))
    return redirects
  const db = new Database(file, { readonly: true, safeIntegers: true })
  try {
    for (const row of db.query('SELECT id, successor, since FROM redirect').iterate() as Iterable<{ id: bigint, successor: bigint | null, since: string }>)
      redirects.set(BigInt.asUintN(64, row.id).toString(), { successor: row.successor === null ? null : BigInt.asUintN(64, row.successor).toString(), since: row.since })
  }
  finally {
    db.close()
  }
  return redirects
}

/** What became of the previous release's streets, as the build that wrote `dir`'s table counted them; null when it did not. */
export function readStreetIdCounts(dir: string): { previous: string, countries: RedirectCounts['countries'] } | null {
  const file = join(dir, REDIRECTS_FILE)
  if (!existsSync(file))
    return null
  const db = new Database(file, { readonly: true })
  try {
    const meta = new Map((db.query('SELECT key, value FROM meta').all() as Array<{ key: string, value: string }>).map(row => [row.key, row.value]))
    const countries = meta.get('countries')
    return countries ? { previous: meta.get('previous') ?? '', countries: JSON.parse(countries) as RedirectCounts['countries'] } : null
  }
  finally {
    db.close()
  }
}

/** A read handle for serving: one prepared point query. */
export interface RedirectFile {
  /** `undefined` when the id has no row; `null` for a tombstone. */
  get: (id: string) => string | null | undefined
  close: () => void
}

export function openRedirects(file: string): RedirectFile {
  // A plain read-only open: Bun's SQLite on Linux does not parse `file:` URIs.
  const db = new Database(file, { readonly: true, safeIntegers: true })
  db.run('PRAGMA query_only = 1')
  db.run('PRAGMA cache_size = -128')
  db.run('PRAGMA mmap_size = 0')
  const query = db.prepare('SELECT successor FROM redirect WHERE id = ?')
  return {
    get(id) {
      let key: bigint
      try {
        key = BigInt.asIntN(64, BigInt(id))
      }
      catch {
        return undefined
      }
      const row = query.get(key) as { successor: bigint | null } | null
      if (!row)
        return undefined
      return row.successor === null ? null : BigInt.asUintN(64, row.successor).toString()
    },
    close() {
      query.finalize()
      db.close()
    },
  }
}
