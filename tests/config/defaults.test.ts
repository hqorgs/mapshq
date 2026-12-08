import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * config/mapshq.ts falls back to a default for every unset `MAPS_*`
 * variable (`env.MAPS_X ?? default`, the Stacks idiom) and config/env.ts
 * declares the same default in the schema. The two must not drift. A
 * variable may first fall back to another `MAPS_*` variable with `||`.
 */
const read = (file: string): string => readFileSync(join(import.meta.dir, '..', '..', 'config', file), 'utf8')

describe('MAPS_* defaults', () => {
  it('match between the env schema and config/mapshq.ts', () => {
    const schema = Object.fromEntries([...read('env.ts').matchAll(/\n {2}(MAPS_[A-Z0-9_]+): \{\n {4}validation: [^\n]+\n {4}default: ([^\n]+),\n/g)].map(m => [m[1]!, m[2]!]))
    // `env.A || env.B || default` falls back to another MAPS_* variable
    // first; the literal at the end of the chain is still A's default.
    const used = Object.fromEntries([...read('mapshq.ts').matchAll(/env\.(MAPS_[A-Z0-9_]+) (?:\?\?|\|\|) (?:env\.MAPS_[A-Z0-9_]+ (?:\?\?|\|\|) )*([^\n]+),\n/g)].map(m => [m[1]!, m[2]!]))
    expect(Object.keys(used).length).toBeGreaterThan(10)
    expect(Object.keys(used).sort()).toEqual(Object.keys(schema).sort())
    expect(used).toEqual(schema)
  })
})
