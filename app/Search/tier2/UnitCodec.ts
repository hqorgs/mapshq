/**
 * Secondary address / unit normalization, matching and binary list codec (#147,
 * docs/data/tier2-format.md).
 *
 * Units (apartments, suites, flats, boxes, floors) hang off their base house
 * number in the Tier 2 street blob. This module provides:
 * - Cross-country designator normalization (`Apartment 4b` -> `Apt 4B`,
 *   `Suite 200` -> `Ste 200`, `Boîte 3` -> `Bte 3`, `Wohnung 5` -> `Whg 5`).
 * - Value-level matching so `4B`, `#4b`, `Apt 4B` and `Apartment 4B` all match
 *   each other, plus prefix matching for live typeahead (`4` -> `Apt 4A`, `Apt 4B`).
 * - Standalone `encodeUnitList` / `decodeUnitList` matching the exact Tier 2
 *   varint + zigzag wire format.
 */

import type { UnitEntry } from './codec'
import { foldText } from '../normalize'
import { COORD_SCALE, Tier2FormatError } from './codec'

/** Canonical display designators keyed by folded designator word/abbreviation. */
export const UNIT_DESIGNATORS: Readonly<Record<string, string>> = {
  '#': '#',
  'apt': 'Apt',
  'appt': 'Apt',
  'apartment': 'Apt',
  'appartement': 'App',
  'app': 'App',
  'ste': 'Ste',
  'suite': 'Ste',
  'unit': 'Unit',
  'un': 'Unit',
  'flat': 'Flat',
  'fl': 'Fl',
  'floor': 'Fl',
  'rm': 'Rm',
  'room': 'Rm',
  'bldg': 'Bldg',
  'building': 'Bldg',
  'lot': 'Lot',
  'spc': 'Spc',
  'space': 'Spc',
  'bte': 'Bte',
  'boite': 'Bte',
  'bus': 'Bus',
  'whg': 'Whg',
  'wohnung': 'Whg',
  'etg': 'Etg',
  'etage': 'Etg',
  'top': 'Top',
  'tur': 'Tür',
  'int': 'Int',
  'interno': 'Int',
  'scala': 'Scala',
  'piso': 'Piso',
  'puerta': 'Puerta',
  'pta': 'Pta',
  'esc': 'Esc',
  'escalera': 'Esc',
  'lgh': 'Lgh',
  'lagenhet': 'Lgh',
  'leil': 'Leil',
  'as': 'As',
  'asunto': 'As',
  'lok': 'Lok',
  'lokal': 'Lok',
  'm': 'm.',
  'tv': 'tv.',
  'th': 'th.',
  'mf': 'mf.',
}

const DESIGNATOR_PREFIX = /^(#|apt\.?|appt\.?|apartment|appartement|app\.?|ste\.?|suite|unit|flat|fl\.?|floor|rm\.?|room|bldg\.?|building|lot|spc\.?|space|bte\.?|bo[iî]te|bus|whg\.?|wohnung|etg\.?|etage|top|t[üu]r|int\.?|interno|piso|puerta|pta\.?|lgh\.?|l[äa]genhet|leil\.?|as\.?|asunto|lok\.?|lokal)\s*(.+)$/i

/**
 * Normalize a raw unit string from an address source or query into a clean
 * display form (`apartment 4b` -> `Apt 4B`, `# 12` -> `#12`, `4b` -> `4B`).
 */
export function normalizeUnit(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, ' ')
  if (!trimmed) return ''
  const m = DESIGNATOR_PREFIX.exec(trimmed)
  if (m) {
    const rawDes = foldText(m[1]!.replace(/\.$/, '')) || (m[1] === '#' ? '#' : '')
    const canonicalDes = UNIT_DESIGNATORS[rawDes] ?? m[1]!
    const value = m[2]!.trim().toUpperCase()
    if (!value) return canonicalDes
    return canonicalDes === '#' ? `#${value}` : `${canonicalDes} ${value}`
  }
  return trimmed.toUpperCase()
}

/**
 * Strip any leading designator and fold to compact lowercase so `Apt 4B`,
 * `Apartment 4b`, `#4B` and `4B` all produce `"4b"`.
 */
export function canonicalUnitValue(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const m = DESIGNATOR_PREFIX.exec(trimmed)
  const core = m ? m[2]! : trimmed
  return foldText(core).replace(/\s+/g, '')
}

export interface UnitMatchResult {
  exact?: UnitEntry
  prefix: UnitEntry[]
}

/**
 * Match a user's unit query against a base number's unit list:
 * - `exact`: exact match on canonical value or full folded string.
 * - `prefix`: units whose canonical value starts with the queried value (for typeahead).
 */
export function matchUnit(units: readonly UnitEntry[], query: string): UnitMatchResult {
  const needle = canonicalUnitValue(query)
  const fullNeedle = foldText(query).replace(/\s+/g, '')
  if (!needle && !fullNeedle)
    return { prefix: [...units] }

  // As written first: floor 1 door 11 (`1 11`) is not floor 11 door 1.
  let exact = units.find(u => foldText(u.unit) === foldText(query))
  const prefix: UnitEntry[] = []
  for (const u of units) {
    const val = canonicalUnitValue(u.unit)
    const full = foldText(u.unit).replace(/\s+/g, '')
    if (val === needle || full === fullNeedle) {
      exact ??= u
      prefix.push(u)
    }
    else if (needle && val.startsWith(needle)) {
      prefix.push(u)
    }
  }
  return { ...(exact ? { exact } : {}), prefix }
}

// --- standalone binary unit-list codec (mirrors Tier 2 spec) -----------------

const utf8 = new TextEncoder()
// ignoreBOM: a string that starts with U+FEFF (a source's stray BOM inside a
// house number, `1\uFEFFL`) must decode to itself, not lose it.
const fromUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function writeVarint(buf: number[], n: number): void {
  if (!Number.isSafeInteger(n) || n < 0)
    throw new Tier2FormatError(`unit varint out of range: ${n}`)
  let v = n
  while (v >= 0x80) {
    buf.push((v % 0x80) | 0x80)
    v = Math.floor(v / 0x80)
  }
  buf.push(v)
}

function writeZigzag(buf: number[], n: number): void {
  writeVarint(buf, n >= 0 ? n * 2 : -n * 2 - 1)
}

function readVarint(blob: Uint8Array, state: { pos: number }): number {
  let result = 0
  let mul = 1
  for (let i = 0; i < 8; i++) {
    if (state.pos >= blob.length)
      throw new Tier2FormatError('unit list truncated')
    const b = blob[state.pos++]!
    result += (b & 0x7F) * mul
    if (b < 0x80) return result
    mul *= 0x80
  }
  throw new Tier2FormatError('unit varint too long')
}

function readZigzag(blob: Uint8Array, state: { pos: number }): number {
  const n = readVarint(blob, state)
  return n % 2 === 0 ? n / 2 : -(n + 1) / 2
}

/**
 * Encode a list of secondary units relative to their base number coordinate
 * `(baseLatE6, baseLngE6)` using the Tier 2 unitHeader (`count * 2 + isAddress`)
 * and per-unit coordinate delta encoding.
 */
export function encodeUnitList(
  units: readonly UnitEntry[],
  baseLatE6: number,
  baseLngE6: number,
  isAddress = true,
): Uint8Array {
  const out: number[] = []
  writeVarint(out, units.length * 2 + (isAddress ? 1 : 0))
  for (const u of units) {
    if (!Number.isInteger(u.latE6) || Math.abs(u.latE6) > 90 * COORD_SCALE)
      throw new Tier2FormatError(`unit latE6 out of range: ${u.latE6}`)
    if (!Number.isInteger(u.lngE6) || Math.abs(u.lngE6) > 180 * COORD_SCALE)
      throw new Tier2FormatError(`unit lngE6 out of range: ${u.lngE6}`)
    const bytes = utf8.encode(u.unit)
    writeVarint(out, bytes.length)
    for (const b of bytes) out.push(b)
    writeZigzag(out, u.latE6 - baseLatE6)
    writeZigzag(out, u.lngE6 - baseLngE6)
  }
  return new Uint8Array(out)
}

/** Decode a standalone unit-list blob back into `{ isAddress, units }`. */
export function decodeUnitList(
  blob: Uint8Array,
  baseLatE6: number,
  baseLngE6: number,
): { isAddress: boolean, units: UnitEntry[] } {
  const state = { pos: 0 }
  const header = readVarint(blob, state)
  const isAddress = header % 2 === 1
  const count = Math.floor(header / 2)
  if (count * 3 > blob.length - state.pos)
    throw new Tier2FormatError(`unit count ${count} exceeds blob`)
  const units: UnitEntry[] = Array.from({ length: count })
  for (let i = 0; i < count; i++) {
    const len = readVarint(blob, state)
    if (state.pos + len > blob.length)
      throw new Tier2FormatError('unit string truncated')
    let unit: string
    try {
      unit = fromUtf8.decode(blob.subarray(state.pos, state.pos + len))
    }
    catch {
      throw new Tier2FormatError('unit string is not valid UTF-8')
    }
    state.pos += len
    const latE6 = baseLatE6 + readZigzag(blob, state)
    const lngE6 = baseLngE6 + readZigzag(blob, state)
    units[i] = { unit, latE6, lngE6 }
  }
  if (state.pos !== blob.length)
    throw new Tier2FormatError('trailing bytes after unit list')
  return { isAddress, units }
}
