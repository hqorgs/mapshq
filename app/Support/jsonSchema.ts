/**
 * A small JSON Schema (2020-12) checker for the keywords MapsHQ's published
 * schemas use: type, required, properties, additionalProperties: false,
 * items, enum, pattern, minimum, maximum and format (date-time, uri). It
 * returns every problem with its JSON path, so a failing check says which
 * field is wrong. A keyword it does not know fails loudly instead of passing
 * silently. The build checks the coverage QA report against its schema before
 * writing it (#43), and the tests check the public reports.
 */
type Schema = Record<string, any>

const KNOWN = new Set(['$schema', '$id', 'title', 'description', 'type', 'required', 'properties', 'additionalProperties', 'items', 'enum', 'pattern', 'minimum', 'maximum', 'format'])

function typeOf(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number'
  return typeof value
}

function typeMatches(value: unknown, type: string): boolean {
  const actual = typeOf(value)
  return actual === type || (type === 'number' && actual === 'integer')
}

export function validateSchema(schema: Schema, value: unknown, path = '$'): string[] {
  const problems: string[] = []
  for (const key of Object.keys(schema)) {
    if (!KNOWN.has(key)) problems.push(`${path}: schema keyword ${key} is not supported by this checker`)
  }
  if (schema.type !== undefined) {
    const types: string[] = Array.isArray(schema.type) ? schema.type : [schema.type]
    if (!types.some(t => typeMatches(value, t))) {
      problems.push(`${path}: expected ${types.join(' or ')}, got ${typeOf(value)}`)
      return problems
    }
  }
  if (schema.enum && !schema.enum.some((e: unknown) => e === value)) problems.push(`${path}: ${JSON.stringify(value)} is not one of ${JSON.stringify(schema.enum)}`)
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) problems.push(`${path}: ${JSON.stringify(value)} does not match ${schema.pattern}`)
    if (schema.format === 'date-time' && (!/^\d{4}-\d{2}-\d{2}T/.test(value) || Number.isNaN(Date.parse(value)))) problems.push(`${path}: ${JSON.stringify(value)} is not a date-time`)
    if (schema.format === 'uri' && !/^[a-z][a-z0-9+.-]*:/i.test(value)) problems.push(`${path}: ${JSON.stringify(value)} is not a URI`)
  }
  if (typeof value === 'number' && schema.minimum !== undefined && value < schema.minimum) problems.push(`${path}: ${value} is below ${schema.minimum}`)
  if (typeof value === 'number' && schema.maximum !== undefined && value > schema.maximum) problems.push(`${path}: ${value} is above ${schema.maximum}`)
  if (typeOf(value) === 'object') {
    const object = value as Record<string, unknown>
    for (const key of schema.required ?? []) {
      if (!(key in object)) problems.push(`${path}: missing ${key}`)
    }
    for (const [key, child] of Object.entries(object)) {
      const sub = schema.properties?.[key]
      if (sub) problems.push(...validateSchema(sub, child, `${path}.${key}`))
      else if (schema.additionalProperties === false) problems.push(`${path}: unexpected property ${key}`)
    }
  }
  if (Array.isArray(value) && schema.items) value.forEach((item, i) => problems.push(...validateSchema(schema.items, item, `${path}[${i}]`)))
  return problems
}
