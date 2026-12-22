/**
 * Public feature ids (#58, ADR 0004): `mhq:<kind>:<id>[:<number>[:<unit>]]`.
 *
 * - `kind` is `street`, `place`, `district`, `region`, `country`, `postcode`, `poi` (#145) or `address`.
 * - `id` is the uint64 Tier 1 document id (#33) in decimal.
 * - An `address` id adds the house number as the source spells it, and
 *   optionally a unit; both are percent-encoded, so the id stays one URL
 *   path segment whatever the number holds (`12 bis`, `12/3`, `221B`).
 * - A `postcode` id may add a full unit postcode, compact and upper case
 *   (`mhq:postcode:<area id>:SW1A2AA`, #156): the unit lives in Tier 2, and
 *   `id` is the Tier 1 document of the area it belongs to.
 *
 * `mhq` is the format version: a future encoding uses another prefix and
 * this decoder keeps reading the old one. Clients must treat ids as opaque;
 * the API docs say so, and only this module parses them.
 */

export const FEATURE_KINDS = ['street', 'place', 'district', 'region', 'country', 'postcode', 'address', 'poi'] as const
export type FeatureKind = typeof FEATURE_KINDS[number]

export interface FeatureRef {
  kind: FeatureKind
  /** Tier 1 document id: a uint64 in decimal. */
  id: string
  /** For `address`: the house number as stored. */
  number?: string
  /** For `address`: the unit, when the address is a secondary one. */
  unit?: string
  /** For `postcode`: a full unit postcode in the area `id` names, compact and upper case. */
  postcode?: string
}

const UNIT_POSTCODE = /^[A-Z0-9]{2,10}$/

const PREFIX = 'mhq'
const UINT64_MAX = 18446744073709551615n

export class FeatureIdError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FeatureIdError'
  }
}

function assertDocumentId(id: string): void {
  if (!/^(?:0|[1-9]\d{0,19})$/.test(id) || BigInt(id) > UINT64_MAX)
    throw new FeatureIdError(`not a uint64 document id: ${id}`)
}

/** Percent-encode everything but unreserved characters, so `:` and `/` never appear raw. */
const part = (s: string): string => encodeURIComponent(s).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

export function encodeFeatureId(ref: FeatureRef): string {
  assertDocumentId(ref.id)
  if (ref.postcode !== undefined) {
    if (ref.kind !== 'postcode' || !UNIT_POSTCODE.test(ref.postcode))
      throw new FeatureIdError('only a postcode id carries a unit postcode, compact and upper case')
    return `${PREFIX}:postcode:${ref.id}:${ref.postcode}`
  }
  if (ref.kind !== 'address') {
    if (ref.number !== undefined || ref.unit !== undefined)
      throw new FeatureIdError(`a ${ref.kind} id carries no house number or unit`)
    return `${PREFIX}:${ref.kind}:${ref.id}`
  }
  if (!ref.number)
    throw new FeatureIdError('an address id needs a house number')
  return `${PREFIX}:address:${ref.id}:${part(ref.number)}${ref.unit ? `:${part(ref.unit)}` : ''}`
}

/** Parse a public id, or throw `FeatureIdError` for anything this version did not produce. */
export function decodeFeatureId(value: string): FeatureRef {
  const parts = value.split(':')
  if (parts[0] !== PREFIX)
    throw new FeatureIdError('unknown id format')
  const [, kind, id, number, unit, ...rest] = parts
  if (!kind || !(FEATURE_KINDS as readonly string[]).includes(kind) || !id || rest.length)
    throw new FeatureIdError('malformed id')
  assertDocumentId(id)
  if (kind === 'postcode' && number !== undefined) {
    if (unit !== undefined || !UNIT_POSTCODE.test(number))
      throw new FeatureIdError('malformed id')
    return { kind: 'postcode', id, postcode: number }
  }
  if (kind !== 'address') {
    if (number !== undefined)
      throw new FeatureIdError('malformed id')
    return { kind: kind as FeatureKind, id }
  }
  if (!number)
    throw new FeatureIdError('an address id needs a house number')
  let decodedNumber: string
  let decodedUnit: string | undefined
  try {
    decodedNumber = decodeURIComponent(number)
    decodedUnit = unit === undefined ? undefined : decodeURIComponent(unit)
  }
  catch {
    throw new FeatureIdError('malformed id')
  }
  if (!decodedNumber || decodedUnit === '')
    throw new FeatureIdError('malformed id')
  // Only the canonical spelling is accepted, so one feature has exactly one id.
  const ref: FeatureRef = { kind: 'address', id, number: decodedNumber, ...(decodedUnit ? { unit: decodedUnit } : {}) }
  if (encodeFeatureId(ref) !== value)
    throw new FeatureIdError('non-canonical id')
  return ref
}

/**
 * A typed location (#150) has no document behind it, so its id carries the
 * point itself: `mhq:point:<lat>,<lng>` in degrees to six decimals (about
 * 0.1 m). Retrieving it answers the same result again, from the point.
 */
const POINT = /^mhq:point:(-?\d{1,2}\.\d{6}),(-?\d{1,3}\.\d{6})$/

export function encodePointId(point: { lat: number, lng: number }): string {
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng) || Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180)
    throw new FeatureIdError('not a point on the earth')
  // `-0.000000` and `0.000000` are one point: spell it one way.
  const fixed = (n: number): string => (Object.is(Math.round(n * 1e6), -0) ? 0 : n).toFixed(6).replace(/^-(0\.0+)$/, '$1')
  return `${PREFIX}:point:${fixed(point.lat)},${fixed(point.lng)}`
}

/** The point of a point id, or null when `value` is not one this version produced. */
export function decodePointId(value: string): { lat: number, lng: number } | null {
  const match = POINT.exec(value)
  if (!match)
    return null
  const point = { lat: Number(match[1]), lng: Number(match[2]) }
  try {
    return encodePointId(point) === value ? point : null
  }
  catch {
    return null
  }
}
