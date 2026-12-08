import type { ResultCandidate } from '../../../app/Search/format'
import type { StreetDocument } from '../../../app/Search/StreetIndex'
import { describe, expect, it } from 'bun:test'
import { formatResults } from '../../../app/Search/format'
import { RESULT_ENVELOPE_SCHEMA, RESULT_PROPERTIES_SCHEMA } from '../../../app/Search/resultSchema'

type Schema = Record<string, any>

/** The JSON Schema keywords the result schemas use; returns the paths that do not conform. */
function violations(value: unknown, schema: Schema, path = '$'): string[] {
  const out: string[] = []
  const types: string[] = schema.type === undefined ? [] : [schema.type].flat()
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'number' && Number.isInteger(value) && types.includes('integer') ? 'integer' : typeof value
  if (types.length && !types.includes(actual))
    return [`${path}: ${actual} is not ${types.join('|')}`]
  if (schema.enum && !schema.enum.includes(value))
    out.push(`${path}: ${String(value)} not in enum`)
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) out.push(`${path}: below minimum`)
    if (schema.maximum !== undefined && value > schema.maximum) out.push(`${path}: above maximum`)
  }
  if (typeof value === 'string' && schema.pattern && !new RegExp(schema.pattern).test(value))
    out.push(`${path}: does not match ${schema.pattern}`)
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) out.push(`${path}: too few items`)
    if (schema.maxItems !== undefined && value.length > schema.maxItems) out.push(`${path}: too many items`)
    if (schema.items) value.forEach((item, i) => out.push(...violations(item, schema.items, `${path}[${i}]`)))
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required ?? []) {
      if (!(key in value)) out.push(`${path}.${key}: required`)
    }
    for (const [key, child] of Object.entries(value)) {
      const sub = schema.properties?.[key]
      if (sub) out.push(...violations(child, sub, `${path}.${key}`))
      else if (schema.additionalProperties === false) out.push(`${path}.${key}: not allowed`)
    }
  }
  return out
}

function doc(overrides: Partial<StreetDocument>): StreetDocument {
  return {
    id: '1234567890123456789',
    kind: 'street',
    name: 'rue de rivoli',
    locality: ['paris'],
    country: 'FR',
    location: { lat: 48.8606, lng: 2.3376 },
    importance: 1,
    display: { street: 'Rue de Rivoli', locality: 'Paris', postcode: '75001' },
    ...overrides,
  }
}

const candidates: ResultCandidate[] = [
  { document: doc({}), houseNumber: '10', source: 'overture-fr', relevance: 0.9, id: 'mhq_addr_1', bbox: [2.33, 48.86, 2.34, 48.87] } as ResultCandidate,
  { document: doc({}), source: 'overture-fr', relevance: 0.7 },
  { document: doc({ kind: 'place', name: 'paris', display: { locality: 'Paris' } } as Partial<StreetDocument>), source: 'geonames', relevance: 0.6 },
  { document: doc({ kind: 'postcode', name: '75001', display: { postcode: '75001', locality: 'Paris' } } as Partial<StreetDocument>), source: 'overture-fr', relevance: 0.5 },
  { document: doc({ kind: 'poi', name: 'cafe', category: 'coffee', categories: ['coffee', 'bakery'], display: { street: 'Rue de Rivoli', number: '12', locality: 'Paris' } } as Partial<StreetDocument>), source: 'overture-places', relevance: 0.4 },
]

// #65: the OpenAPI document's 200 schema for suggest, search, reverse and
// retrieve. A formatted body that does not conform means the schema (or the
// formatter) changed without the other.
describe('result schema', () => {
  const envelope = formatResults(candidates, 'Data © Overture Maps Foundation', {})

  it('formats every kind of result', () => {
    expect(envelope.results.map(r => r.placeType)).toEqual(['address', 'address', 'place', 'postcode', 'poi'])
  })

  it('describes the formatted envelope', () => {
    expect(violations(envelope, RESULT_ENVELOPE_SCHEMA)).toEqual([])
  })

  it('names every property key the formatter writes', () => {
    const named = Object.keys(RESULT_PROPERTIES_SCHEMA.properties as object)
    for (const result of envelope.results) {
      for (const key of Object.keys(result.properties ?? {}))
        expect(named, key).toContain(key)
    }
  })

  it('catches a body that does not conform', () => {
    expect(violations({ results: [{ text: 'x', center: { lat: 99, lng: 0 } }] }, RESULT_ENVELOPE_SCHEMA).sort()).toEqual(['$.attribution: required', '$.results[0].center.lat: above maximum'])
  })
})
