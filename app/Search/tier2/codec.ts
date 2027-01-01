/**
 * Tier 2 house-number blob, format version 1 (#35, docs/data/tier2-format.md).
 *
 * One blob holds every house number of one street, sorted by (number,
 * suffix), packed with varints and coordinate deltas so the whole of North
 * America and Europe fits in a few gigabytes of page cache. This module is
 * pure: no I/O, no SQLite. The builder (`build.ts`) and the reader worker
 * (`address-store.worker.ts`) both use it.
 */

import { foldText } from '../normalize'
import { lotForm } from '../Query/numberParts'
import { readRegistryNumber, writeRegistryNumber } from '../registryNumber'

/** Bumped on any change to the byte layout. The decoder refuses other versions. */
export const TIER2_FORMAT_VERSION = 1

/** How the point was placed. Kept explicit so confidence mapping (#50) can change without a rebuild. */
export const PLACEMENTS = ['rooftop', 'entrance', 'parcel', 'range'] as const
export type Placement = typeof PLACEMENTS[number]

/** For `range` entries: which numbers of the span exist. */
export const PARITIES = ['all', 'odd', 'even'] as const
export type Parity = typeof PARITIES[number]

/** Coordinates are stored as integers in millionths of a degree. */
export const COORD_SCALE = 1_000_000

/** One secondary address (flat, suite, apartment) hung off a base number. */
export interface UnitEntry {
  unit: string
  latE6: number
  lngE6: number
}

/**
 * A TIGER-style address range (#28): numbers `number`..`end` between two points.
 * Where the entry is one of Hawaii's or Queens' numbers in two parts, the span
 * runs over the second: `94-432` with end 498 is `94-432` to `94-498` (#493).
 */
export interface RangeSpan {
  end: number
  parity: Parity
  endLatE6: number
  endLngE6: number
}

/** One decoded entry. */
export interface HouseNumberEntry {
  /** The numeric part (0 when the house number has none, see `houseNumber`). */
  number: number
  /** What follows the number, verbatim (`bis`, `a`, ` 1/2`, `-45`), or '' when nothing does. */
  suffix: string
  /** The municipality's number, where a house has one beside its street number (`677` of `677/10`, #241). */
  registry?: string
  /** The house number exactly as the source wrote it. */
  houseNumber: string
  latE6: number
  lngE6: number
  placement: Placement
  /** Index into the store's global source table. */
  sourceId: number
  /** The source slug, when the decoder was given the source table. */
  source?: string
  postcode?: string
  /** False when the entry exists only to carry units (no unit-less address at this number). */
  isAddress: boolean
  units?: UnitEntry[]
  range?: RangeSpan
}

/** One address as the builder receives it. */
export interface AddressInput {
  houseNumber: string
  unit?: string | null
  latE6: number
  lngE6: number
  postcode?: string | null
  /** Index into the store's global source table. */
  sourceId: number
  placement: Placement
  range?: RangeSpan
}

export class Tier2FormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'Tier2FormatError'
  }
}

// --- house number parsing ----------------------------------------------------

/** Marks a string-table entry that is a whole house number with no usable numeric part. */
const VERBATIM = '\u0000'
/** In a stored suffix, what follows is the registry number of `677/10` (#241): number 10, suffix `<mark>677`. */
const REGISTRY = '\u0002'
/** The largest house number kept as a number; a longer one is kept as text, which no range can start or end at. */
export const MAX_NUMERIC_HOUSE_NUMBER = 999_999_999
/** The widest range entry allowed (TIGER ranges are one block face, far narrower). */
export const MAX_RANGE_SPAN = 10_000

/**
 * Split a house number into its numeric part and suffix so that
 * `String(number) + suffix` gives the input back. A value with no leading
 * digits, a leading zero, or a number too large to sort numerically is kept
 * verbatim (number 0, suffix marked), which round-trips just as exactly.
 */
export function parseHouseNumber(raw: string): { number: number, suffix: string } {
  const len = raw.length
  if (len === 0)
    return { number: 0, suffix: VERBATIM }
  const first = raw.charCodeAt(0)
  if (first === 48 /* '0' */) {
    if (len === 1)
      return { number: 0, suffix: '' }
    return { number: 0, suffix: VERBATIM + raw }
  }
  if (first < 49 || first > 57)
    return { number: 0, suffix: VERBATIM + raw }
  let num = first - 48
  let i = 1
  while (i < len) {
    const c = raw.charCodeAt(i)
    if (c < 48 || c > 57)
      break
    if (i === 9)
      return { number: 0, suffix: VERBATIM + raw }
    num = num * 10 + (c - 48)
    i++
  }
  if (i === len)
    return { number: num, suffix: '' }
  if (raw.charCodeAt(i) === 0 /* VERBATIM */)
    return { number: 0, suffix: VERBATIM + raw }
  return { number: num, suffix: raw.slice(i) }
}

/** How a street's number is sorted and stored: a two-part number under its street number, where the country has them. */
function storedHouseNumber(raw: string, registryNumbers: boolean): { number: number, suffix: string } {
  const pair = registryNumbers ? readRegistryNumber(raw) : null
  // Only a value that reads back as written: `677 / 10` stays as it is.
  return pair && writeRegistryNumber(pair) === raw
    ? { number: pair.number, suffix: `${pair.suffix}${REGISTRY}${pair.registry}` }
    : parseHouseNumber(raw)
}

/** A stored suffix as its own suffix and the registry number, when it has one. */
function splitStoredSuffix(stored: string): { suffix: string, registry?: string } {
  const at = stored.startsWith(VERBATIM) ? -1 : stored.indexOf(REGISTRY)
  return at < 0 ? { suffix: stored } : { suffix: stored.slice(0, at), registry: stored.slice(at + 1) }
}

function renderHouseNumber(number: number, suffix: string, registry?: string): string {
  if (registry !== undefined)
    return writeRegistryNumber({ registry, number, suffix })
  return number === 0 && suffix.startsWith(VERBATIM) ? suffix.slice(1) : String(number) + suffix
}

/** Suffix ordering: plain code-unit order, the same in encoder and search. */
function compareSuffix(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

// --- byte writer and reader --------------------------------------------------

class Writer {
  private buf = new Uint8Array(256)
  length = 0

  private ensure(n: number): void {
    if (this.length + n <= this.buf.length)
      return
    let size = this.buf.length * 2
    while (size < this.length + n) size *= 2
    const next = new Uint8Array(size)
    next.set(this.buf.subarray(0, this.length))
    this.buf = next
  }

  byte(b: number): void {
    this.ensure(1)
    this.buf[this.length++] = b
  }

  varint(n: number): void {
    if (n >= 0 && n < 0x80 && (n | 0) === n) {
      if (this.length >= this.buf.length) this.ensure(1)
      this.buf[this.length++] = n
      return
    }
    if (!Number.isSafeInteger(n) || n < 0)
      throw new Tier2FormatError(`varint out of range: ${n}`)
    this.ensure(8)
    if (n <= 0xFFFF_FFFF) {
      while (n >= 0x80) {
        this.buf[this.length++] = (n & 0x7F) | 0x80
        n >>>= 7
      }
      this.buf[this.length++] = n
      return
    }
    while (n >= 0x80) {
      this.buf[this.length++] = (n % 0x80) | 0x80
      n = Math.floor(n / 0x80)
    }
    this.buf[this.length++] = n
  }

  zigzag(n: number): void {
    this.varint(n >= 0 ? n * 2 : -n * 2 - 1)
  }

  bytes(b: Uint8Array): void {
    this.ensure(b.length)
    this.buf.set(b, this.length)
    this.length += b.length
  }

  finish(): Uint8Array {
    return this.buf.slice(0, this.length)
  }
}

class Reader {
  pos = 0
  constructor(private readonly buf: Uint8Array) {}

  get done(): boolean {
    return this.pos >= this.buf.length
  }

  byte(): number {
    if (this.pos >= this.buf.length)
      throw new Tier2FormatError('blob truncated')
    return this.buf[this.pos++]!
  }

  varint(): number {
    const buf = this.buf
    const len = buf.length
    let pos = this.pos
    if (pos >= len)
      throw new Tier2FormatError('blob truncated')
    const b0 = buf[pos++]!
    if (b0 < 0x80) {
      this.pos = pos
      return b0
    }
    if (pos < len) {
      const b1 = buf[pos++]!
      if (b1 < 0x80) {
        this.pos = pos
        return (b0 & 0x7F) | (b1 << 7)
      }
      if (pos < len) {
        const b2 = buf[pos++]!
        if (b2 < 0x80) {
          this.pos = pos
          return (b0 & 0x7F) | ((b1 & 0x7F) << 7) | (b2 << 14)
        }
        let result = (b0 & 0x7F) | ((b1 & 0x7F) << 7) | ((b2 & 0x7F) << 14)
        let mul = 2_097_152 // 128^3
        for (let i = 3; i < 8; i++) {
          if (pos >= len)
            throw new Tier2FormatError('blob truncated')
          const b = buf[pos++]!
          result += (b & 0x7F) * mul
          if (b < 0x80) {
            this.pos = pos
            return result
          }
          mul *= 0x80
        }
        throw new Tier2FormatError('varint too long')
      }
    }
    throw new Tier2FormatError('blob truncated')
  }

  /** A varint that counts items of at least `minBytes` each in the rest of the blob. */
  count(minBytes: number): number {
    const n = this.varint()
    if (n * minBytes > this.buf.length - this.pos)
      throw new Tier2FormatError(`count ${n} exceeds the blob`)
    return n
  }

  zigzag(): number {
    const n = this.varint()
    return n % 2 === 0 ? n / 2 : -(n + 1) / 2
  }

  bytes(n: number): Uint8Array {
    if (this.pos + n > this.buf.length)
      throw new Tier2FormatError('blob truncated')
    const out = this.buf.subarray(this.pos, this.pos + n)
    this.pos += n
    return out
  }
}

const utf8 = new TextEncoder()
// ignoreBOM: a string that starts with U+FEFF (a source's stray BOM inside a
// house number, `1\uFEFFL`) must decode to itself, not lose it.
const fromUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

// --- flags -------------------------------------------------------------------

const F_PLACEMENT = 0b0000_0011
const F_UNITS = 0b0000_0100
const F_SUFFIX = 0b0000_1000
const F_POSTCODE = 0b0001_0000
const SOURCE_SHIFT = 5
/** Source slot 7 means "the per-blob source index follows as a varint". */
const SOURCE_ESCAPE = 7

// --- coordinate prediction ---------------------------------------------------

/**
 * An entry's point is stored as a delta from a prediction: the last entry
 * with the same number parity (the same side of the street in most
 * countries), or the previous entry when no entry of that parity has been
 * seen. The first entry is relative to (0, 0). On French data this saves
 * about 0.7 bytes per address over plain previous-entry deltas.
 */
class Predictor {
  private lat = 0
  private lng = 0
  private has0 = false
  private lat0 = 0
  private lng0 = 0
  private has1 = false
  private lat1 = 0
  private lng1 = 0

  predictLat(number: number): number {
    return (number & 1) === 0 ? (this.has0 ? this.lat0 : this.lat) : (this.has1 ? this.lat1 : this.lat)
  }

  predictLng(number: number): number {
    return (number & 1) === 0 ? (this.has0 ? this.lng0 : this.lng) : (this.has1 ? this.lng1 : this.lng)
  }

  update(number: number, lat: number, lng: number): void {
    this.lat = lat
    this.lng = lng
    if ((number & 1) === 0) {
      this.has0 = true
      this.lat0 = lat
      this.lng0 = lng
    }
    else {
      this.has1 = true
      this.lat1 = lat
      this.lng1 = lng
    }
  }
}

// --- encoder -----------------------------------------------------------------

interface Group {
  number: number
  suffix: string
  base: AddressInput
  isAddress: boolean
  units: AddressInput[]
}

function checkCoord(v: number, limit: number, what: string): void {
  if (!Number.isInteger(v) || Math.abs(v) > limit * COORD_SCALE)
    throw new Tier2FormatError(`${what} out of range: ${v}`)
}

/**
 * Turn a street's addresses into entries: sort by (number, suffix), and hang
 * addresses that differ only by unit off one base entry. Addresses at the
 * same number with a different postcode, source or placement stay separate
 * entries, so every unit inherits its base's attributes exactly.
 */
function group(addresses: readonly AddressInput[], registryNumbers: boolean): Group[] {
  const parsed = addresses.map((a, i) => {
    checkCoord(a.latE6, 90, 'latitude')
    checkCoord(a.lngE6, 180, 'longitude')
    if (!Number.isInteger(a.sourceId) || a.sourceId < 0)
      throw new Tier2FormatError(`bad source id ${a.sourceId}`)
    if (!PLACEMENTS.includes(a.placement))
      throw new Tier2FormatError(`bad placement ${String(a.placement)}`)
    if ((a.placement === 'range') !== (a.range !== undefined))
      throw new Tier2FormatError('a range entry needs placement "range" and a span, and only it')
    if (a.range && a.unit)
      throw new Tier2FormatError('a range entry cannot carry a unit')
    return { a, i, ...storedHouseNumber(a.houseNumber, registryNumbers) }
  })
  parsed.sort((x, y) => x.number - y.number || compareSuffix(x.suffix, y.suffix) || x.i - y.i)

  const groups: Group[] = []
  const open = new Map<string, Group>()
  let runKey = ''
  for (const p of parsed) {
    const key = `${p.number}\u0001${p.suffix}`
    if (key !== runKey) {
      open.clear()
      runKey = key
    }
    if (p.a.range) {
      groups.push({ number: p.number, suffix: p.suffix, base: p.a, isAddress: true, units: [] })
      continue
    }
    const attr = `${p.a.postcode ?? ''}\u0001${p.a.sourceId}\u0001${p.a.placement}`
    const g = open.get(attr)
    if (p.a.unit) {
      if (g)
        g.units.push(p.a)
      else {
        const created: Group = { number: p.number, suffix: p.suffix, base: p.a, isAddress: false, units: [p.a] }
        groups.push(created)
        open.set(attr, created)
      }
    }
    else if (g && !g.isAddress) {
      g.base = p.a
      g.isAddress = true
    }
    else {
      const created: Group = { number: p.number, suffix: p.suffix, base: p.a, isAddress: true, units: [] }
      groups.push(created)
      open.set(attr, created)
    }
  }
  return groups
}

/**
 * Encode one street's addresses into a version 1 blob. `registryNumbers` says
 * the country writes `677/10` for a registry and a street number (#241).
 */
export function encodeStreet(addresses: readonly AddressInput[], options: { registryNumbers?: boolean } = {}): Uint8Array {
  const groups = group(addresses, options.registryNumbers ?? false)

  const strings: string[] = []
  const stringIndex = new Map<string, number>()
  const str = (s: string): number => {
    let i = stringIndex.get(s)
    if (i === undefined) {
      i = strings.length
      strings.push(s)
      stringIndex.set(s, i)
    }
    return i
  }
  const sources: number[] = []
  const sourceIndex = new Map<number, number>()
  const src = (id: number): number => {
    let i = sourceIndex.get(id)
    if (i === undefined) {
      i = sources.length
      sources.push(id)
      sourceIndex.set(id, i)
    }
    return i
  }
  // Register strings and sources in entry order so frequent ones get small indexes.
  for (const g of groups) {
    if (g.suffix)
      str(g.suffix)
    if (g.base.postcode)
      str(g.base.postcode)
    src(g.base.sourceId)
    for (const u of g.units) str(u.unit!)
  }

  const w = new Writer()
  w.byte(TIER2_FORMAT_VERSION)
  w.varint(groups.length)
  w.varint(strings.length)
  for (const s of strings) {
    const b = utf8.encode(s)
    w.varint(b.length)
    w.bytes(b)
  }
  w.varint(sources.length)
  for (const s of sources) w.varint(s)

  let prevNumber = 0
  const pred = new Predictor()
  let prevPostcode: string | undefined
  for (const g of groups) {
    const b = g.base
    const si = sourceIndex.get(b.sourceId)!
    const postcode = b.postcode || undefined
    let flags = PLACEMENTS.indexOf(b.placement)
    if (g.units.length) flags |= F_UNITS
    if (g.suffix) flags |= F_SUFFIX
    if (postcode !== prevPostcode) flags |= F_POSTCODE
    flags |= Math.min(si, SOURCE_ESCAPE) << SOURCE_SHIFT
    w.byte(flags)
    w.varint(g.number - prevNumber)
    if (g.suffix) w.varint(stringIndex.get(g.suffix)!)
    w.zigzag(b.latE6 - pred.predictLat(g.number))
    w.zigzag(b.lngE6 - pred.predictLng(g.number))
    if (si >= SOURCE_ESCAPE) w.varint(si)
    if (postcode !== prevPostcode) w.varint(postcode === undefined ? 0 : stringIndex.get(postcode)! + 1)
    if (b.range) {
      const r = b.range
      const from = rangeStart(g)
      if (!Number.isInteger(r.end) || r.end < from || r.end - from > MAX_RANGE_SPAN)
        throw new Tier2FormatError(`bad range end ${r.end} for ${g.number}${g.suffix}`)
      checkCoord(r.endLatE6, 90, 'latitude')
      checkCoord(r.endLngE6, 180, 'longitude')
      w.varint((r.end - from) * 4 + PARITIES.indexOf(r.parity))
      w.zigzag(r.endLatE6 - b.latE6)
      w.zigzag(r.endLngE6 - b.lngE6)
    }
    if (g.units.length) {
      w.varint(g.units.length * 2 + (g.isAddress ? 1 : 0))
      for (const u of g.units) {
        w.varint(stringIndex.get(u.unit!)!)
        w.zigzag(u.latE6 - b.latE6)
        w.zigzag(u.lngE6 - b.lngE6)
      }
    }
    prevNumber = g.number
    pred.update(g.number, b.latE6, b.lngE6)
    prevPostcode = postcode
  }
  return w.finish()
}

// --- decoder -----------------------------------------------------------------

/** A decoded street: its entries in (number, suffix) order. */
export interface DecodedStreet {
  version: number
  entries: HouseNumberEntry[]
}

interface Header {
  count: number
  strings: string[]
  sources: number[]
}

function readHeader(r: Reader): Header {
  const version = r.byte()
  if (version !== TIER2_FORMAT_VERSION)
    throw new Tier2FormatError(`unsupported Tier 2 blob version ${version} (this build reads ${TIER2_FORMAT_VERSION})`)
  // Every entry takes at least three bytes and every table item at least one,
  // so a count larger than what is left is corruption, not a reason to allocate.
  const count = r.count(3)
  const strings: string[] = Array.from({ length: r.count(1) })
  for (let i = 0; i < strings.length; i++) {
    try {
      strings[i] = fromUtf8.decode(r.bytes(r.varint()))
    }
    catch (error) {
      throw error instanceof Tier2FormatError ? error : new Tier2FormatError('string table is not valid UTF-8')
    }
  }
  const sources: number[] = Array.from({ length: r.count(1) })
  for (let i = 0; i < sources.length; i++) sources[i] = r.varint()
  return { count, strings, sources }
}

function at<T>(list: readonly T[], i: number, what: string): T {
  if (i < 0 || i >= list.length)
    throw new Tier2FormatError(`${what} index ${i} out of range`)
  return list[i]!
}

/**
 * Decode entries one at a time. `stop` is called with each entry's number and
 * suffix before the rest of it is materialized; returning true ends the walk
 * early, which is how `scanHouseNumber` searches without decoding the tail.
 */
function* walk(blob: Uint8Array, sourceTable?: readonly string[]): Generator<HouseNumberEntry> {
  const r = new Reader(blob)
  const h = readHeader(r)
  let number = 0
  const pred = new Predictor()
  let postcode: string | undefined
  for (let n = 0; n < h.count; n++) {
    const flags = r.byte()
    number += r.varint()
    const { suffix, registry } = splitStoredSuffix(flags & F_SUFFIX ? at(h.strings, r.varint(), 'suffix') : '')
    const lat = pred.predictLat(number) + r.zigzag()
    const lng = pred.predictLng(number) + r.zigzag()
    pred.update(number, lat, lng)
    const slot = flags >> SOURCE_SHIFT
    const si = slot === SOURCE_ESCAPE ? r.varint() : slot
    if (flags & F_POSTCODE) {
      const p = r.varint()
      postcode = p === 0 ? undefined : at(h.strings, p - 1, 'postcode')
    }
    const placement = PLACEMENTS[flags & F_PLACEMENT]!
    const sourceId = at(h.sources, si, 'source')
    const entry: HouseNumberEntry = {
      number,
      suffix,
      ...(registry !== undefined ? { registry } : {}),
      houseNumber: renderHouseNumber(number, suffix, registry),
      latE6: lat,
      lngE6: lng,
      placement,
      sourceId,
      isAddress: true,
    }
    if (sourceTable)
      entry.source = at(sourceTable, sourceId, 'global source')
    if (postcode !== undefined)
      entry.postcode = postcode
    if (placement === 'range') {
      const v = r.varint()
      const parity = PARITIES[v % 4]
      if (!parity)
        throw new Tier2FormatError('bad range parity')
      entry.range = { end: rangeStart(entry) + Math.floor(v / 4), parity, endLatE6: lat + r.zigzag(), endLngE6: lng + r.zigzag() }
    }
    if (flags & F_UNITS) {
      const v = r.varint()
      entry.isAddress = v % 2 === 1
      const unitCount = Math.floor(v / 2)
      if (unitCount * 3 > blob.length - r.pos)
        throw new Tier2FormatError(`unit count ${unitCount} exceeds the blob`)
      const units: UnitEntry[] = Array.from({ length: unitCount })
      for (let u = 0; u < units.length; u++)
        units[u] = { unit: at(h.strings, r.varint(), 'unit'), latE6: lat + r.zigzag(), lngE6: lng + r.zigzag() }
      entry.units = units
    }
    yield entry
  }
  if (!r.done)
    throw new Tier2FormatError('trailing bytes after the last entry')
}

/** Decode a whole blob. `sources` is the store's global source table, used to fill `source`. */
export function decodeStreet(blob: Uint8Array, sources?: readonly string[]): DecodedStreet {
  return { version: TIER2_FORMAT_VERSION, entries: [...walk(blob, sources)] }
}

/** The number of entries, read from the header alone. */
export function entryCount(blob: Uint8Array): number {
  const r = new Reader(blob)
  const version = r.byte()
  if (version !== TIER2_FORMAT_VERSION)
    throw new Tier2FormatError(`unsupported Tier 2 blob version ${version}`)
  return r.varint()
}

/** Bytes taken by the header (version, counts, string and source tables). */
export function headerLength(blob: Uint8Array): number {
  const r = new Reader(blob)
  readHeader(r)
  return r.pos
}

/** Flatten decoded entries back into one record per address (the inverse of `encodeStreet`, up to order). */
export function toAddresses(entries: readonly HouseNumberEntry[]): AddressInput[] {
  const out: AddressInput[] = []
  for (const e of entries) {
    const base = { houseNumber: e.houseNumber, postcode: e.postcode ?? null, sourceId: e.sourceId, placement: e.placement }
    if (e.isAddress)
      out.push({ ...base, unit: null, latE6: e.latE6, lngE6: e.lngE6, ...(e.range ? { range: e.range } : {}) })
    for (const u of e.units ?? []) out.push({ ...base, unit: u.unit, latE6: u.latE6, lngE6: u.lngE6 })
  }
  return out
}

// --- search ------------------------------------------------------------------

/** What a house-number search found on one street. */
export interface HouseNumberMatch {
  /** Entries at exactly this number and suffix (several when sources disagree or units differ). */
  exact: HouseNumberEntry[]
  /** Every point entry at this number, whatever its suffix (`12`, `12a`, `12-14`), for falling back from a suffix the data lacks. */
  sameNumber: HouseNumberEntry[]
  /** The nearest entry below the number with the same parity, for interpolation. */
  below?: HouseNumberEntry
  /** The nearest entry above the number with the same parity. */
  above?: HouseNumberEntry
  /** A range entry whose span covers the number. */
  range?: HouseNumberEntry
  /** The number looked for as `range` counts, when that runs over the second part (455 of `94-455`, #493). */
  rangeNumber?: number
  /** The street number looked for, when it is not the leading number that was typed (`10` of `677/10`, #241). */
  target?: { number: number, suffix: string }
}

interface Target { number: number, suffix: string, registry?: string }

/**
 * Search a street for a typed number, reading it as a two-part number where
 * the street has them (#241): `10` is the street number, `677/10` must agree
 * on both, and `677` is the registry number when no house has it as its street
 * number. `search` finds one target; `registered` lists the entries with a
 * registry number, or is empty for every other street.
 */
function searchTyped(houseNumber: string, search: (target: Target) => HouseNumberMatch, registered: () => HouseNumberEntry[]): HouseNumberMatch {
  const typed = parseHouseNumber(houseNumber)
  const plain = withLetterMarks(search(typed), typed.suffix)
  if (plain.exact.length)
    return plain
  const pair = readRegistryNumber(houseNumber)
  if (!pair && (typed.suffix !== '' || typed.number === 0 || plain.sameNumber.length))
    return plain
  const entries = registered()
  if (!entries.length)
    return plain
  if (pair) {
    const found = search(pair)
    if (found.exact.length || found.sameNumber.length)
      return { ...found, target: { number: pair.number, suffix: pair.suffix } }
  }
  const registry = pair?.registry ?? String(typed.number)
  const houses = entries.filter(e => e.registry === registry)
  if (!houses.length)
    return plain
  // Two numbers that disagree: the registry's house stands in, not as an exact match.
  return pair
    ? { exact: [], sameNumber: houses, target: { number: houses[0]!.number, suffix: houses[0]!.suffix } }
    : { exact: houses, sameNumber: houses }
}

/**
 * The comparable form of a house-number suffix, so the ways one suffix is
 * written match each other (#50): `a`, ` A`, `-a`, `/a` and `.a` give `a`;
 * ` bis` and `bis` give `bis`; a fraction written apart (` 1/2`) gives
 * `_1/2`; a compound second number keeps its separator (`-14`, `/3`) so it
 * never collides with a letter suffix. Toronto's `624.0 A` is 624A (#292).
 * A verbatim value is folded as names are: `Vecstārasti` is found by `vecstarasti` (#293).
 * No number is `S-N` in Spain's register and `SN` in Mexico's.
 */
export function canonicalSuffix(suffix: string): string {
  if (suffix.startsWith(VERBATIM))
    return VERBATIM + (lotForm(foldText(suffix.slice(1)).replace(/^sn$/, 's n')) || suffix.slice(1).toLowerCase())
  const s = suffix.normalize('NFKC').toLowerCase().replace(/^\.0(?=\s)/, '')
  let m = /^[\s.\-/]*(\p{L}+)\.?$/u.exec(s)
  if (m)
    return m[1]!
  m = /^\s+(\d+)\s*\/\s*(\d+)$/.exec(s)
  if (m)
    return `_${m[1]}/${m[2]}`
  m = /^\s*([\-\u2013\/])\s*(\d+)\s*(\p{L}*)$/u.exec(s)
  if (m)
    return `${m[1] === '/' ? '/' : '-'}${m[2]}${m[3]}`
  return s.replace(/\s+/g, '')
}

const ASCII = /^[\0-\x7F]*$/
const LATIN = /^[\0-\x7F\p{Script=Latin}]*$/u

/**
 * The match with a letter found by its plain form where the street has none
 * written as typed (#295): `2d` finds 2Đ, and `24a` the 24А a register wrote
 * with a Cyrillic letter. A mark that was typed is meant: `2đ` is never 2D.
 */
function withLetterMarks(match: HouseNumberMatch, typed: string): HouseNumberMatch {
  if (match.exact.length || !typed || typed.startsWith(VERBATIM))
    return match
  const plain = foldText(canonicalSuffix(typed))
  const marked = !ASCII.test(typed) && LATIN.test(typed)
  const exact = !plain ? [] : match.sameNumber.filter(({ suffix }) => (ASCII.test(suffix) ? !marked && !ASCII.test(typed) : true) && foldText(canonicalSuffix(suffix)) === plain)
  return exact.length ? { ...match, exact } : match
}

const sameSuffix = (a: string, b: string): boolean => a === b || canonicalSuffix(a) === canonicalSuffix(b)

/** The second part of a number in two (432 of `94-432`), from its suffix; undefined where there is none. */
function secondPart(suffix: string): number | undefined {
  if (suffix === '')
    return undefined
  const part = /^-(\d{1,6})$/.exec(canonicalSuffix(suffix))?.[1]
  return part === undefined ? undefined : Number(part)
}

/** The number a range entry starts at: its own, or the second part of one in two (#493). */
export function rangeStart({ number, suffix }: Pick<HouseNumberEntry, 'number' | 'suffix'>): number {
  return secondPart(suffix) ?? number
}

/** The number a range entry has to cover for the one typed, or undefined where they are not written alike: 94 and 455 are none of `94-432` to `94-498`. */
function askedOfRange(e: Pick<HouseNumberEntry, 'number' | 'suffix'>, number: number, suffix: string): number | undefined {
  if (secondPart(e.suffix) === undefined)
    return number
  return e.number === number ? secondPart(suffix) : undefined
}

function covers(e: HouseNumberEntry, number: number, suffix: string): boolean {
  const r = e.range
  const n = r && askedOfRange(e, number, suffix)
  if (!r || n === undefined || n < rangeStart(e) || n > r.end)
    return false
  return r.parity === 'all' || (r.parity === 'odd') === (n % 2 === 1)
}

/** Keeps a range that covers the number typed. One that is written as it is, in two parts, comes before one of whole numbers. */
function keepRange(match: HouseNumberMatch, e: HouseNumberEntry, suffix: string): void {
  const n = secondPart(e.suffix) === undefined ? undefined : secondPart(suffix)
  if (match.range && (n === undefined || match.rangeNumber !== undefined))
    return
  match.range = e
  if (n !== undefined)
    match.rangeNumber = n
}

/** Binary search for the first entry with number >= n. */
function lowerBound(entries: readonly HouseNumberEntry[], n: number): number {
  let lo = 0
  let hi = entries.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (entries[mid]!.number < n) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * Find a house number in a decoded street by binary search. The suffix is
 * compared in its canonical form (`canonicalSuffix`), so `12 A`, `12-a`
 * and `12a` find each other.
 */
export function findHouseNumber(street: DecodedStreet | readonly HouseNumberEntry[], houseNumber: string): HouseNumberMatch {
  const entries = Array.isArray(street) ? street as readonly HouseNumberEntry[] : (street as DecodedStreet).entries
  return searchTyped(houseNumber, target => findTarget(entries, target), () => entries.filter(e => e.registry !== undefined))
}

function findTarget(entries: readonly HouseNumberEntry[], { number, suffix, registry }: Target): HouseNumberMatch {
  const match: HouseNumberMatch = { exact: [], sameNumber: [] }
  const start = lowerBound(entries, number)
  let end = start
  for (; end < entries.length && entries[end]!.number === number; end++) {
    const e = entries[end]!
    if (sameSuffix(e.suffix, suffix) && (registry === undefined || e.registry === registry)) match.exact.push(e)
    if (e.placement !== 'range') match.sameNumber.push(e)
    if (number !== 0 && covers(e, number, suffix)) keepRange(match, e, suffix)
  }
  if (number === 0)
    return match
  // Walk down for the nearest same-parity point and a covering range. A range
  // never spans more than MAX_RANGE_SPAN numbers, which bounds the walk once
  // the point is found.
  for (let i = start - 1; i >= 0; i--) {
    const e = entries[i]!
    if (!match.range && covers(e, number, suffix)) keepRange(match, e, suffix)
    if (!match.below && e.number > 0 && e.placement !== 'range' && e.number % 2 === number % 2) match.below = e
    if (match.below && (match.range || e.number + MAX_RANGE_SPAN < number)) break
  }
  for (let i = end; i < entries.length; i++) {
    const e = entries[i]!
    if (e.placement !== 'range' && e.number % 2 === number % 2) {
      match.above = e
      break
    }
  }
  return match
}

interface LazyHeader {
  count: number
  stringCount: number
  strStarts: Int32Array
  strLens: Int32Array
  strCache: Array<string | undefined>
  sources: number[]
}

function readLazyHeader(r: Reader, blobLen: number): LazyHeader {
  const version = r.byte()
  if (version !== TIER2_FORMAT_VERSION)
    throw new Tier2FormatError(`unsupported Tier 2 blob version ${version} (this build reads ${TIER2_FORMAT_VERSION})`)
  const count = r.count(3)
  const stringCount = r.count(1)
  const strStarts = new Int32Array(stringCount)
  const strLens = new Int32Array(stringCount)
  for (let i = 0; i < stringCount; i++) {
    const len = r.varint()
    const start = r.pos
    if (start + len > blobLen)
      throw new Tier2FormatError('blob truncated')
    strStarts[i] = start
    strLens[i] = len
    r.pos = start + len
  }
  const sourceCount = r.count(1)
  const sources: number[] = Array.from({ length: sourceCount })
  for (let i = 0; i < sourceCount; i++) sources[i] = r.varint()
  return { count, stringCount, strStarts, strLens, strCache: Array.from({ length: stringCount }), sources }
}

/**
 * Search a blob without decoding all of it: records string-table byte spans
 * lazily, walks entries inline with zero object/string allocations for skipped
 * entries below the target, and stops at the first same-parity number past the
 * target. Also returns the total entry count to avoid a second header parse.
 */
export function scanHouseNumberWithCount(blob: Uint8Array, houseNumber: string, sources?: readonly string[]): { count: number, match: HouseNumberMatch } {
  let count = 0
  const match = searchTyped(houseNumber, (target) => {
    const found = scanTarget(blob, target, sources)
    count = found.count
    return found.match
  }, () => hasRegistryNumbers(blob) ? decodeStreet(blob, sources).entries.filter(e => e.registry !== undefined) : [])
  return { count, match }
}

/** Whether a street holds two-part numbers, from its string table alone. */
function hasRegistryNumbers(blob: Uint8Array): boolean {
  const h = readLazyHeader(new Reader(blob), blob.length)
  for (let i = 0; i < h.stringCount; i++) {
    const start = h.strStarts[i]!
    if (blob[start] !== 0 && blob.subarray(start, start + h.strLens[i]!).includes(REGISTRY.charCodeAt(0)))
      return true
  }
  return false
}

function scanTarget(blob: Uint8Array, { number: target, suffix: targetSuffix, registry: targetRegistry }: Target, sources?: readonly string[]): { count: number, match: HouseNumberMatch } {
  const targetCanon = targetSuffix === '' ? '' : canonicalSuffix(targetSuffix)
  const targetParity = target % 2
  const match: HouseNumberMatch = { exact: [], sameNumber: [] }

  const r = new Reader(blob)
  const h = readLazyHeader(r, blob.length)
  let number = 0
  const pred = new Predictor()
  let postcodeIdx = -1

  const decodeString = (i: number, what: string): string => {
    if (i < 0 || i >= h.stringCount)
      throw new Tier2FormatError(`${what} index ${i} out of range`)
    let s = h.strCache[i]
    if (s === undefined) {
      const start = h.strStarts[i]!
      const len = h.strLens[i]!
      try {
        s = fromUtf8.decode(blob.subarray(start, start + len))
      }
      catch {
        throw new Tier2FormatError('string table is not valid UTF-8')
      }
      h.strCache[i] = s
    }
    return s
  }

  // Track the nearest same-parity candidate below `target` as primitives so we
  // only allocate its `HouseNumberEntry` / strings / `UnitEntry[]` once at the end.
  let hasBelow = false
  let belowNumber = 0
  let belowSuffixIdx = -1
  let belowLat = 0
  let belowLng = 0
  let belowPlacement: Placement = 'rooftop'
  let belowSourceId = 0
  let belowPostcodeIdx = -1
  let belowUnitsPos = -1

  const decodeUnitsAt = (pos: number, baseLat: number, baseLng: number): { isAddress: boolean, units: UnitEntry[] } => {
    const saved = r.pos
    r.pos = pos
    const v = r.varint()
    const isAddress = v % 2 === 1
    const unitCount = Math.floor(v / 2)
    if (unitCount * 3 > blob.length - r.pos)
      throw new Tier2FormatError(`unit count ${unitCount} exceeds the blob`)
    const units: UnitEntry[] = Array.from({ length: unitCount })
    for (let u = 0; u < unitCount; u++)
      units[u] = { unit: decodeString(r.varint(), 'unit'), latE6: baseLat + r.zigzag(), lngE6: baseLng + r.zigzag() }
    r.pos = saved
    return { isAddress, units }
  }

  const skipUnits = (): void => {
    const v = r.varint()
    const unitCount = Math.floor(v / 2)
    if (unitCount * 3 > blob.length - r.pos)
      throw new Tier2FormatError(`unit count ${unitCount} exceeds the blob`)
    for (let u = 0; u < unitCount; u++) {
      r.varint()
      r.varint()
      r.varint()
    }
  }

  const buildEntry = (
    num: number,
    sufIdx: number,
    lat: number,
    lng: number,
    placement: Placement,
    sourceId: number,
    pcIdx: number,
    range: RangeSpan | undefined,
    unitsPos: number,
  ): HouseNumberEntry => {
    const { suffix: suf, registry } = splitStoredSuffix(sufIdx >= 0 ? decodeString(sufIdx, 'suffix') : '')
    const entry: HouseNumberEntry = {
      number: num,
      suffix: suf,
      ...(registry !== undefined ? { registry } : {}),
      houseNumber: renderHouseNumber(num, suf, registry),
      latE6: lat,
      lngE6: lng,
      placement,
      sourceId,
      isAddress: true,
    }
    if (sources)
      entry.source = at(sources, sourceId, 'global source')
    if (pcIdx >= 0)
      entry.postcode = decodeString(pcIdx, 'postcode')
    if (range)
      entry.range = range
    if (unitsPos >= 0) {
      const u = decodeUnitsAt(unitsPos, lat, lng)
      entry.isAddress = u.isAddress
      entry.units = u.units
    }
    return entry
  }

  for (let n = 0; n < h.count; n++) {
    const flags = r.byte()
    number += r.varint()
    const suffixIdx = flags & F_SUFFIX ? r.varint() : -1
    const lat = pred.predictLat(number) + r.zigzag()
    const lng = pred.predictLng(number) + r.zigzag()
    pred.update(number, lat, lng)
    const slot = flags >> SOURCE_SHIFT
    const si = slot === SOURCE_ESCAPE ? r.varint() : slot
    if (flags & F_POSTCODE) {
      const p = r.varint()
      postcodeIdx = p === 0 ? -1 : p - 1
    }
    const placement = PLACEMENTS[flags & F_PLACEMENT]!
    const sourceId = at(h.sources, si, 'source')

    let range: RangeSpan | undefined
    if (placement === 'range') {
      const v = r.varint()
      const parity = PARITIES[v % 4]
      if (!parity)
        throw new Tier2FormatError('bad range parity')
      const from = suffixIdx < 0 ? number : rangeStart({ number, suffix: decodeString(suffixIdx, 'suffix') })
      range = { end: from + Math.floor(v / 4), parity, endLatE6: lat + r.zigzag(), endLngE6: lng + r.zigzag() }
    }

    const hasUnits = (flags & F_UNITS) !== 0
    const unitsPos = hasUnits ? r.pos : -1
    if (hasUnits)
      skipUnits()

    if (number > target) {
      if (target === 0)
        break
      if (placement !== 'range' && number % 2 === targetParity) {
        match.above = buildEntry(number, suffixIdx, lat, lng, placement, sourceId, postcodeIdx, range, unitsPos)
        break
      }
      continue
    }

    if (number === target) {
      const { suffix, registry } = splitStoredSuffix(suffixIdx >= 0 ? decodeString(suffixIdx, 'suffix') : '')
      const suffixMatches = (suffix === targetSuffix || (suffix === '' ? targetCanon === '' : canonicalSuffix(suffix) === targetCanon))
        && (targetRegistry === undefined || registry === targetRegistry)
      const isRange = placement === 'range'
      const entry = buildEntry(number, suffixIdx, lat, lng, placement, sourceId, postcodeIdx, range, unitsPos)
      if (suffixMatches) match.exact.push(entry)
      if (!isRange) match.sameNumber.push(entry)
      if (target !== 0 && covers(entry, target, targetSuffix)) keepRange(match, entry, targetSuffix)
      continue
    }

    if (target === 0)
      continue

    // A range over the second part of a number covers only numbers that begin as it does.
    if (!match.range && range !== undefined && suffixIdx < 0 && target <= range.end && (range.parity === 'all' || (range.parity === 'odd') === (targetParity === 1)))
      match.range = buildEntry(number, suffixIdx, lat, lng, placement, sourceId, postcodeIdx, range, unitsPos)

    if (number > 0 && placement !== 'range' && number % 2 === targetParity) {
      hasBelow = true
      belowNumber = number
      belowSuffixIdx = suffixIdx
      belowLat = lat
      belowLng = lng
      belowPlacement = placement
      belowSourceId = sourceId
      belowPostcodeIdx = postcodeIdx
      belowUnitsPos = unitsPos
    }
  }

  if (hasBelow)
    match.below = buildEntry(belowNumber, belowSuffixIdx, belowLat, belowLng, belowPlacement, belowSourceId, belowPostcodeIdx, undefined, belowUnitsPos)

  return { count: h.count, match }
}

/**
 * Search a blob without decoding all of it: walks entries inline with zero
 * object/unit allocations for skipped entries below the target, and stops at
 * the first same-parity number past the target.
 */
export function scanHouseNumber(blob: Uint8Array, houseNumber: string, sources?: readonly string[]): HouseNumberMatch {
  return scanHouseNumberWithCount(blob, houseNumber, sources).match
}

/** Degrees from a stored coordinate. */
export function toDegrees(e6: number): number {
  return e6 / COORD_SCALE
}

/** A stored coordinate from degrees (rounded to the nearest millionth). */
export function fromDegrees(deg: number): number {
  return Math.round(deg * COORD_SCALE)
}
