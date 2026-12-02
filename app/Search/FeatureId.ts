/**
 * Public feature ids (#58, ADR 0004): `mhq:<kind>:<id>[:<number>[:<unit>]]`.
 *
 * - `kind` is `street`, `place`, `postcode` or `address`.
 * - `id` is the uint64 Tier 1 document id (#33) in decimal.
 * - An `address` id adds the house number as the source spells it, and
 *   optionally a unit; both are percent-encoded, so the id stays one URL
 *   path segment whatever the number holds (`12 bis`, `12/3`, `221B`).
 *
 * `mhq` is the format version: a future encoding uses another prefix and
 * this decoder keeps reading the old one. Clients must treat ids as opaque;
 * the API docs say so, and only this module parses them.
 */

export const FEATURE_KINDS = ['street', 'place', 'postcode', 'address'] as const
export type FeatureKind = typeof FEATURE_KINDS[number]

export interface FeatureRef {
  kind: FeatureKind
  /** Tier 1 document id: a uint64 in decimal. */
  id: string
  /** For `address`: the house number as stored. */
  number?: string
  /** For `address`: the unit, when the address is a secondary one. */
  unit?: string
}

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
