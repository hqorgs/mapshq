/**
 * A timezone's offset at a moment (#154), from the runtime's own tz database
 * (ICU, through `Intl`), so the rules are as current as the runtime and the
 * boundary index only has to say which zone a point is in.
 */

import { invalidParameter } from '../../Support/ApiError'

export interface ZoneOffset {
  /** Seconds east of UTC at `at`: `-18000` for New York in winter. */
  utcOffsetSeconds: number
  /** Whether daylight-saving time is in force at `at`. */
  dst: boolean
  /**
   * The abbreviation in use, `EST`, `CEST` or `AEST`; where English has none,
   * the tz database's numeric form: `-03`, `+0530`, and `GMT` at zero.
   */
  abbreviation: string
}

/**
 * English locales whose CLDR data names zones of their own region: `EST` in
 * en-US, `CEST` and `BST` in en-GB, `AEST` in en-AU, `IST` in en-IN, `SAST`
 * in en-ZA. CLDR gives a short name only where it is in common use there, and
 * a `GMT+2` style offset otherwise; the first real name wins.
 */
const ABBREVIATION_LOCALES = ['en-US', 'en-GB', 'en-IE', 'en-AU', 'en-NZ', 'en-IN', 'en-CA', 'en-ZA', 'en-SG', 'en-HK', 'en-PH', 'en-PK', 'en-JP', 'en-KR', 'en-MX'] as const

const formats = new Map<string, Intl.DateTimeFormat>()
const abbreviations = new Map<string, string>()

function format(timeZone: string, timeZoneName: 'longOffset' | 'short', locale = 'en-US'): Intl.DateTimeFormat {
  const key = `${locale}|${timeZoneName}|${timeZone}`
  let found = formats.get(key)
  if (!found) {
    found = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName })
    formats.set(key, found)
  }
  return found
}

function zoneName(formatter: Intl.DateTimeFormat, at: Date): string {
  return formatter.formatToParts(at).find(part => part.type === 'timeZoneName')?.value ?? ''
}

/** `GMT`, `GMT+05:30` or `GMT-04:00` in seconds. */
function offsetSeconds(timeZone: string, at: Date): number {
  const name = zoneName(format(timeZone, 'longOffset'), at)
  const match = /^GMT(?:([+-])(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(name)
  if (!match)
    throw new RangeError(`Unexpected offset ${JSON.stringify(name)} for ${timeZone}`)
  if (!match[1])
    return 0
  const seconds = Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0)
  return match[1] === '-' ? -seconds : seconds
}

/** Whether the runtime's tz database knows `timeZone`. */
export function knownTimeZone(timeZone: string): boolean {
  try {
    format(timeZone, 'longOffset')
    return true
  }
  catch {
    return false
  }
}

/**
 * The zone's offset, daylight-saving state and abbreviation at `at`.
 *
 * Daylight-saving time is in force when the offset is above the zone's
 * standard offset that year, taken as the lower of its offsets in January and
 * July, which holds in both hemispheres. A zone whose law calls its summer
 * time standard and its winter time a negative saving (Europe/Dublin) is
 * reported the usual way: summer is `dst: true`.
 *
 * Throws a RangeError when the runtime does not know the zone.
 */
export function zoneOffset(timeZone: string, at: Date): ZoneOffset {
  const utcOffsetSeconds = offsetSeconds(timeZone, at)
  const year = at.getUTCFullYear()
  const standard = Math.min(offsetSeconds(timeZone, new Date(Date.UTC(year, 0, 1))), offsetSeconds(timeZone, new Date(Date.UTC(year, 6, 1))))
  return {
    utcOffsetSeconds,
    dst: utcOffsetSeconds > standard,
    abbreviation: abbreviation(timeZone, at, utcOffsetSeconds),
  }
}

/** The zone's abbreviation at `at`, which has `offset`; see `ZoneOffset.abbreviation`. */
function abbreviation(timeZone: string, at: Date, offset: number): string {
  const key = `${timeZone}|${offset}`
  let found = abbreviations.get(key)
  if (found === undefined) {
    found = ABBREVIATION_LOCALES.map(locale => zoneName(format(timeZone, 'short', locale), at)).find(name => name && !/^(?:GMT|UTC)[+-]/.test(name)) ?? numericAbbreviation(offset)
    abbreviations.set(key, found)
  }
  return found
}

/** The tz database's form for a zone without a name: `-03`, `+0530`, `GMT` at zero. */
export function numericAbbreviation(offset: number): string {
  if (offset === 0)
    return 'GMT'
  const minutes = Math.abs(offset) / 60
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0')
  const mm = minutes % 60 ? String(minutes % 60).padStart(2, '0') : ''
  return `${offset < 0 ? '-' : '+'}${hh}${mm}`
}

const ISO_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/i

/** Whether the fields name a real moment: `Date.parse` rolls 30 February over to 2 March. */
function realDateTime(text: string): boolean {
  const [, y, mo, d, h, mi, s] = ISO_DATE_TIME.exec(text)!.map(Number) as number[]
  const day = new Date(Date.UTC(y!, mo! - 1, d!))
  return day.getUTCFullYear() === y && day.getUTCMonth() === mo! - 1 && day.getUTCDate() === d && h! < 24 && mi! < 60 && (Number.isNaN(s) || s! < 60)
}

/** `at` may be at most this far from now, either way: 100 years. */
const MAX_DISTANCE_MS = 100 * 365.25 * 24 * 3600 * 1000

/**
 * `at`: an ISO 8601 date-time with a zone (`2026-03-08T07:00:00Z`,
 * `…+01:00`), or Unix seconds. Without one, now.
 */
export function parseAt(raw: unknown, now: number = Date.now()): Date {
  const text = String(raw ?? '').trim()
  if (!text)
    return new Date(now)
  let ms: number
  if (/^-?\d{1,12}$/.test(text))
    ms = Number(text) * 1000
  else if (ISO_DATE_TIME.test(text) && realDateTime(text))
    ms = Date.parse(text)
  else
    throw invalidParameter('at', 'at must be an ISO 8601 date-time with a zone, such as 2026-03-08T07:00:00Z, or Unix seconds')
  if (!Number.isFinite(ms) || Math.abs(ms - now) > MAX_DISTANCE_MS)
    throw invalidParameter('at', 'at must be a real moment within 100 years of now')
  return new Date(ms)
}
