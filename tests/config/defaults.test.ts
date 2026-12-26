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
    // `MAPS_WAF_FORWARD_*` are consumed in `config/security.ts` (`waf.forward`) rather than `config/mapshq.ts`.
    const security = read('security.ts')
    for (const key of ['MAPS_WAF_FORWARD_URL', 'MAPS_WAF_FORWARD_TOKEN'] as const) {
      expect(security).toContain(`env.${key}`)
      delete schema[key]
    }
    // The builder and benchmark machines' variables are read in `config/cloud.ts` (`jobMachines`, #38, #6),
    // and so is the replacement host a restore deploys to (`MAPS_RESTORE_HOST`, #95), and
    // whether the API edge Worker is declared (`MAPS_EDGE_WORKER`, #62).
    const cloud = read('cloud.ts')
    for (const key of ['MAPS_BUILD_RELEASE', 'MAPS_BUILD_COUNTRIES', 'MAPS_BUILD_UPLOAD', 'MAPS_BUILD_WORKERS', 'MAPS_BUILD_OVERTURE', 'MAPS_BUILDER_MARKET', 'MAPS_BENCH_INSTANCE', 'MAPS_BENCH_RUN', 'MAPS_BENCH_RELEASE', 'MAPS_BENCH_FROM', 'MAPS_BUILDER_AWS_ACCESS_KEY_ID', 'MAPS_BUILDER_AWS_SECRET_ACCESS_KEY', 'MAPS_RESTORE_HOST', 'MAPS_EDGE_WORKER'] as const) {
      expect(cloud).toContain(key)
      delete schema[key]
    }
    // `env.A || env.B || default` falls back to another MAPS_* variable
    // first; the literal at the end of the chain is still A's default.
    const used = Object.fromEntries([...read('mapshq.ts').matchAll(/env\.(MAPS_[A-Z0-9_]+) (?:\?\?|\|\|) (?:env\.MAPS_[A-Z0-9_]+ (?:\?\?|\|\|) )*([^\n]+?)\)?,\n/g)].map((m) => {
      const val = m[2]!
      // A conditional fallback `(env.OTHER ? ... : '')` defaults to the trailing literal when OTHER is unset.
      const ternary = val.match(/:\s*('[^']*'|\d+|true|false)$/)
      return [m[1]!, ternary ? ternary[1]! : val]
    }))
    expect(Object.keys(used).length).toBeGreaterThan(10)
    expect(Object.keys(used).sort()).toEqual(Object.keys(schema).sort())
    expect(used).toEqual(schema)
  })
})
