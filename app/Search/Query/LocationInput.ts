/**
 * Queries that are already a location (#150): a coordinate pair, typed as
 * decimals or degrees-minutes-seconds, or a plus code. These are answered from
 * the coordinate itself and never searched as text.
 *
 * Accepted, as the whole query:
 *
 * - Decimal degrees: `48.8584, 2.2945`, `48.8584 2.2945`, `-33.8568;151.2153`,
 *   and with comma decimals when the pair is split by a space or `;`
 *   (`48,8584 2,2945`). Both numbers need a fractional part, so `12, 5` or
 *   `12,5 main st` stay address text.
 * - Hemisphere letters: `48.8584 N, 2.2945 E`, `N 48.8584 E 2.2945`, `33.86S 151.21E`.
 * - Degrees, minutes and seconds: `48°51'30.2"N 2°17'40.2"E`, `48° 51.5' N, 2° 17.7' E`,
 *   with ASCII or typographic primes.
 * - Plus codes: full (`8FW4V75V+8Q`) or short (`V75V+8Q`), the short one
 *   optionally followed by a locality (`V75V+8Q Paris`).
 *
 * Without hemisphere letters a pair is read latitude first. When the numbers
 * fit either way round (both within 90), the other reading is offered second,
 * so the answer is stable; when only one order is valid, only that one is.
 */

import type { LatLng } from '../StreetIndex'
import { isFullPlusCode, isShortPlusCode } from './plusCode'

export type LocationInputKind = 'coordinate' | 'plus_code'

export type LocationInput =
  | {
    kind: 'coordinate'
    /** One reading, or two when latitude and longitude could be either number; the likelier first. */
    candidates: LatLng[]
  }
  | {
    kind: 'plus_code'
    /** Upper case, as typed otherwise. */
    code: string
    /** A full code locates itself; a short one needs a reference point. */
    full: boolean
    /** Text after a short code, naming the place to recover it near. */
    locality?: string
  }

const NEEDS_CANONICAL = /[º˚′’‘´`″“”\t\r\n]|''| {2}/

/** Typographic marks to their ASCII forms, and runs of spaces to one. */
function canonical(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed || !NEEDS_CANONICAL.test(trimmed))
    return trimmed
  return trimmed
    .replace(/[º˚]/g, '°')
    .replace(/[′’‘´`]/g, '\'')
    .replace(/[″“”]|''/g, '"')
    .replace(/\s+/g, ' ')
}

const DECIMAL = /^([+-]?\d{1,3}\.\d+)\s*[,; ]\s*([+-]?\d{1,3}\.\d+)$/
const COMMA_DECIMAL = /^([+-]?\d{1,3},\d+)\s*[; ]\s*([+-]?\d{1,3},\d+)$/

/**
 * One axis's number: degrees, then minutes and seconds only after a degree
 * sign, so `48 51` is never read as one axis. Groups: degrees, degree sign,
 * minutes, seconds.
 */
const NUM = String.raw`([+-]?\d{1,3}(?:\.\d+)?)(?:\s*(°)(?:\s*(\d{1,2}(?:\.\d+)?)\s*'(?:\s*(\d{1,2}(?:\.\d+)?)\s*")?)?)?`
/** `N 48.85 E 2.29`: each letter before its number. */
const LEADING = new RegExp(String.raw`^([NSEW])\s*${NUM}\s*[,;/]?\s*([NSEW])\s*${NUM}$`, 'i')
/** `48.85 N, 2.29 E`, `48°51'30"N 2°17'40"E`: each letter after its number. */
const TRAILING = new RegExp(String.raw`^${NUM}\s*([NSEW])\s*[,;/]?\s*${NUM}\s*([NSEW])$`, 'i')
/** `48.85° 2.29°`: no letters, so the degree signs say it is a coordinate. */
const BARE = new RegExp(String.raw`^${NUM}(?:\s*[,;/]\s*|\s+)${NUM}$`)

// At least four digits before `+`: shorter short codes are valid but repeat every 0.05° (about 5 km), and nobody types them.
const PLUS_CODE = /^([23456789CFGHJMPQRVWX0]{4,8}\+[23456789CFGHJMPQRVWX]*)(?:[ ,]+(.+))?$/i

interface Axis {
  value: number
  /** `lat`, `lng`, or unknown when no letter said. */
  axis: 'lat' | 'lng' | null
}

const valid = (point: LatLng): boolean => Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180

/** The readings of two numbers with no letters to say which is which. */
function readings(first: number, second: number): LatLng[] {
  const asTyped = { lat: first, lng: second }
  const swapped = { lat: second, lng: first }
  const out: LatLng[] = []
  if (valid(asTyped))
    out.push(asTyped)
  if (valid(swapped) && first !== second)
    out.push(swapped)
  return out
}

function axis(letter: string | undefined, [degrees, degreeMark, minutes, seconds]: Array<string | undefined>): Axis | null {
  const upper = letter?.toUpperCase()
  // Without a letter, it takes a degree sign to say this is a coordinate at all.
  if (!upper && !degreeMark)
    return null
  const deg = Number(degrees)
  const min = minutes === undefined ? 0 : Number(minutes)
  const sec = seconds === undefined ? 0 : Number(seconds)
  if (min >= 60 || sec >= 60)
    return null
  // Minutes and seconds refine whole degrees (and seconds whole minutes); a fraction on both is ambiguous.
  if ((minutes !== undefined && !Number.isInteger(deg)) || (seconds !== undefined && !Number.isInteger(min)))
    return null
  const signed = degrees!.startsWith('-')
  const southOrWest = upper === 'S' || upper === 'W'
  // Mixing a leading minus sign with any hemisphere letter (`-33.8 S` or `-33.8 N`) is contradictory: refuse rather than guess.
  if (signed && upper)
    return null
  const magnitude = Math.abs(deg) + min / 60 + sec / 3600
  const negative = signed || southOrWest
  return {
    value: negative ? -magnitude : magnitude,
    axis: upper === 'N' || upper === 'S' ? 'lat' : upper === 'E' || upper === 'W' ? 'lng' : null,
  }
}

function fromAxes(a: Axis, b: Axis): LatLng[] {
  if (a.axis && b.axis) {
    if (a.axis === b.axis)
      return []
    const point = a.axis === 'lat' ? { lat: a.value, lng: b.value } : { lat: b.value, lng: a.value }
    return valid(point) ? [point] : []
  }
  if (a.axis || b.axis) {
    // One letter says which axis its number is; the other number is the other axis.
    const aIsLat = a.axis ? a.axis === 'lat' : b.axis === 'lng'
    const point = aIsLat ? { lat: a.value, lng: b.value } : { lat: b.value, lng: a.value }
    return valid(point) ? [point] : []
  }
  return readings(a.value, b.value)
}

function isHemisphereLetter(code: number): boolean {
  // N/S/E/W or n/s/e/w
  return code === 78 || code === 83 || code === 69 || code === 87
    || code === 110 || code === 115 || code === 101 || code === 119
}

/** The location a query is, or null when it is text to search. */
export function parseLocationInput(raw: string): LocationInput | null {
  // Fast-reject plain text queries: every coordinate has a digit and every
  // plus code has `+`.
  let hasDigitOrPlus = false
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i)
    if ((c >= 48 && c <= 57) || c === 43) {
      hasDigitOrPlus = true
      break
    }
  }
  if (!hasDigitOrPlus)
    return null

  const q = canonical(raw)
  if (!q || q.length > 128)
    return null

  if (q.includes('+')) {
    const plus = PLUS_CODE.exec(q)
    if (plus) {
      const code = plus[1]!.toUpperCase()
      if (isFullPlusCode(code))
        return { kind: 'plus_code', code, full: true }
      if (isShortPlusCode(code)) {
        const locality = plus[2]?.trim()
        return { kind: 'plus_code', code, full: false, ...(locality ? { locality } : {}) }
      }
      return null
    }
  }

  const decimal = (q.includes('.') ? DECIMAL.exec(q) : null) ?? (q.includes(',') ? COMMA_DECIMAL.exec(q) : null)
  if (decimal) {
    const first = Number(decimal[1]!.replace(',', '.'))
    const second = Number(decimal[2]!.replace(',', '.'))
    const candidates = readings(first, second)
    return candidates.length ? { kind: 'coordinate', candidates } : null
  }

  const startsHemi = isHemisphereLetter(q.charCodeAt(0))
  const endsHemi = isHemisphereLetter(q.charCodeAt(q.length - 1))
  const hasDegree = q.includes('°')
  if (!startsHemi && !endsHemi && !hasDegree)
    return null

  let axes: [Axis | null, Axis | null] | null = null
  const leading = startsHemi ? LEADING.exec(q) : null
  const trailing = !leading && endsHemi ? TRAILING.exec(q) : null
  const bare = !leading && !trailing && hasDegree ? BARE.exec(q) : null
  if (leading)
    axes = [axis(leading[1], leading.slice(2, 6)), axis(leading[6], leading.slice(7, 11))]
  else if (trailing)
    axes = [axis(trailing[5], trailing.slice(1, 5)), axis(trailing[10], trailing.slice(6, 10))]
  else if (bare)
    axes = [axis(undefined, bare.slice(1, 5)), axis(undefined, bare.slice(5, 9))]
  if (axes) {
    const [a, b] = axes
    if (!a || !b)
      return null
    const candidates = fromAxes(a, b)
    return candidates.length ? { kind: 'coordinate', candidates } : null
  }
  return null
}
