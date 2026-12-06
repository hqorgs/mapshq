/**
 * Open Location Codes ("plus codes"), for queries that are already a place
 * (#150). Written from the published specification
 * (github.com/google/open-location-code/blob/main/Documentation/Specification/specification.md):
 *
 * - Twenty digits, `23456789CFGHJMPQRVWX`, so no vowels and no look-alikes.
 * - A full code is eight digits, `+`, then two or three more: `8FW4V75V+8Q`.
 *   The first ten digits are five latitude/longitude pairs of 20°, 1°, 0.05°,
 *   0.0025° and 0.000125°; each digit after that splits the cell into a 5 by
 *   4 grid.
 * - A short code drops two, four or six leading digits (`V75V+8Q`) and is
 *   recovered against a nearby point: the nearest cell with that suffix.
 * - `0` pads a code shorter than eight digits (`8FW40000+`), and then nothing
 *   may follow the `+`.
 */

import type { LatLng } from '../StreetIndex'

const ALPHABET = '23456789CFGHJMPQRVWX'
const SEPARATOR = '+'
const SEPARATOR_POSITION = 8
const PADDING = '0'
const PAIR_RESOLUTIONS = [20, 1, 0.05, 0.0025, 0.000125]
const GRID_ROWS = 5
const GRID_COLUMNS = 4
const MAX_DIGITS = 15

export interface CodeArea {
  south: number
  west: number
  north: number
  east: number
  /** The middle of the cell, where a code is taken to point. */
  center: LatLng
  /** Significant digits, not counting padding. */
  length: number
}

const digit = (char: string): number => ALPHABET.indexOf(char)

/** Whether `code` is a well-formed plus code, full or short. */
export function isValidPlusCode(input: string): boolean {
  const code = input.toUpperCase()
  const separator = code.indexOf(SEPARATOR)
  if (separator < 0 || separator !== code.lastIndexOf(SEPARATOR) || separator > SEPARATOR_POSITION || separator % 2 === 1)
    return false
  const padding = code.indexOf(PADDING)
  if (padding >= 0) {
    // Padding only in a full-length prefix, from an even position, in pairs, and nothing after `+`.
    if (separator < SEPARATOR_POSITION || padding === 0 || padding % 2 === 1)
      return false
    const pad = code.slice(padding, separator)
    if (!/^0+$/.test(pad) || pad.length % 2 === 1 || code.length > separator + 1)
      return false
  }
  // One digit after the separator locates nothing: the grid starts with two.
  if (code.length - separator - 1 === 1)
    return false
  const digits = code.replace(SEPARATOR, '').replace(/0+/, '')
  return digits.length > 0 && digits.length <= MAX_DIGITS && [...digits].every(c => digit(c) >= 0)
}

/** A valid code with all eight leading digits, inside the world. */
export function isFullPlusCode(input: string): boolean {
  const code = input.toUpperCase()
  if (!isValidPlusCode(code) || code.indexOf(SEPARATOR) !== SEPARATOR_POSITION)
    return false
  // The first pair cannot put the point beyond 90° north or 180° east.
  return digit(code[0]!) * 20 < 180 && digit(code[1]!) * 20 < 360
}

/** A valid code with leading digits dropped, to be recovered against a nearby point. */
export function isShortPlusCode(input: string): boolean {
  const code = input.toUpperCase()
  return isValidPlusCode(code) && code.indexOf(SEPARATOR) < SEPARATOR_POSITION
}

/** The cell a full code names. Throws for anything but a full code. */
export function decodePlusCode(input: string): CodeArea {
  const code = input.toUpperCase()
  if (!isFullPlusCode(code))
    throw new Error(`Not a full plus code: ${input}`)
  const digits = code.replace(SEPARATOR, '').replace(/0+$/, '').slice(0, MAX_DIGITS)

  // Count cells in whole numbers and divide once at the end, so an edge such
  // as 48.858375 comes out exactly and not as 48.858374999999995.
  let latCells = 0
  let lngCells = 0
  const pairs = Math.min(digits.length, 10) / 2
  for (let i = 0; i < pairs * 2; i += 2) {
    latCells = latCells * 20 + digit(digits[i]!)
    lngCells = lngCells * 20 + digit(digits[i + 1]!)
  }
  const grid = digits.length - pairs * 2
  for (let i = 10; i < digits.length; i++) {
    const value = digit(digits[i]!)
    latCells = latCells * GRID_ROWS + Math.floor(value / GRID_COLUMNS)
    lngCells = lngCells * GRID_COLUMNS + (value % GRID_COLUMNS)
  }
  // Cells per 20°, the size of the first pair's cell.
  const latScale = 20 ** (pairs - 1) * GRID_ROWS ** grid
  const lngScale = 20 ** (pairs - 1) * GRID_COLUMNS ** grid
  const lat = (cells: number): number => (cells * 20 - 90 * latScale) / latScale
  const lng = (cells: number): number => (cells * 20 - 180 * lngScale) / lngScale
  const south = lat(latCells)
  const north = Math.min(90, lat(latCells + 1))
  const west = lng(lngCells)
  const east = lng(lngCells + 1)
  return {
    south,
    west,
    north,
    east,
    // The middle is half a cell in: (2n + 1) half-cells of 10° per scale.
    center: { lat: Math.min(90, ((2 * latCells + 1) * 10 - 90 * latScale) / latScale), lng: ((2 * lngCells + 1) * 10 - 180 * lngScale) / lngScale },
    length: digits.length,
  }
}

/** Wrap a finite longitude into [-180, 180) in O(1) without looping. */
function wrapLng(lng: number): number {
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180
  return wrapped === 180 ? -180 : wrapped
}

/** The ten-digit code of a point (cells of 0.000125°, about 14 m). */
export function encodePlusCode(point: LatLng): string {
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng))
    throw new RangeError('Plus code coordinates must be finite numbers.')
  const lat = Math.min(90, Math.max(-90, point.lat))
  const lng = wrapLng(point.lng)
  // Whole units of the finest pair, so no floating-point drift decides a digit.
  const units = 1 / PAIR_RESOLUTIONS[4]!
  let latUnits = Math.floor((lat + 90) * units + 1e-9)
  let lngUnits = Math.floor((lng + 180) * units + 1e-9)
  // The north pole is the top edge of the last row, which belongs to the row below.
  latUnits = Math.min(latUnits, 180 * units - 1)
  lngUnits = Math.min(lngUnits, 360 * units - 1)
  let code = ''
  for (let i = 0; i < 5; i++) {
    code = ALPHABET[lngUnits % 20]! + code
    code = ALPHABET[latUnits % 20]! + code
    latUnits = Math.floor(latUnits / 20)
    lngUnits = Math.floor(lngUnits / 20)
  }
  return `${code.slice(0, SEPARATOR_POSITION)}${SEPARATOR}${code.slice(SEPARATOR_POSITION)}`
}

/**
 * The full code a short one stands for near `reference`: the cell with that
 * suffix whose center is nearest. A full code is returned as it is.
 */
export function recoverNearest(input: string, reference: LatLng): string {
  const code = input.toUpperCase()
  if (isFullPlusCode(code))
    return code
  if (!isShortPlusCode(code))
    throw new Error(`Not a plus code: ${input}`)
  if (!Number.isFinite(reference.lat) || !Number.isFinite(reference.lng))
    throw new RangeError('Plus code reference coordinates must be finite numbers.')
  // Compare against the reference as encoding sees it: latitude clipped, longitude in [-180, 180).
  reference = { lat: Math.min(90, Math.max(-90, reference.lat)), lng: wrapLng(reference.lng) }
  const dropped = SEPARATOR_POSITION - code.indexOf(SEPARATOR)
  // The size of the area the dropped digits would have chosen between.
  const resolution = 20 ** (2 - dropped / 2)
  const half = resolution / 2
  const candidate = encodePlusCode(reference).slice(0, dropped) + code
  const area = decodePlusCode(candidate)
  let { lat, lng } = area.center

  // Move one cell over when the reference is nearer a neighbouring one.
  if (reference.lat + half < lat && lat - resolution >= -90)
    lat -= resolution
  else if (reference.lat - half > lat && lat + resolution <= 90)
    lat += resolution
  // Past the antimeridian is fine: encoding wraps the longitude back.
  if (reference.lng + half < lng)
    lng -= resolution
  else if (reference.lng - half > lng)
    lng += resolution

  if (lat === area.center.lat && lng === area.center.lng)
    return candidate
  // The neighbouring cell differs only in the digits the short code dropped.
  return encodePlusCode({ lat, lng }).slice(0, dropped) + code
}
