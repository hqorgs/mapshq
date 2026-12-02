import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * MapsHQ settings come from `config.mapshq` (#16). A direct read of a
 * `MAPS_*` or `TYPESENSE_*` variable in application code bypasses the typed
 * schema in config/env.ts and its defaults, so it is refused here. Only
 * config/ reads the environment.
 */

const ROOT = join(import.meta.dir, '..', '..')
const SCANNED = ['app', 'routes', 'resources', 'database']
const STRAY = /process\.env(?:\.|\[\s*['"`])(?:MAPS|TYPESENSE)_|(?:Bun\.env|import\.meta\.env)(?:\.|\[\s*['"`])(?:MAPS|TYPESENSE)_|\benv\.(?:MAPS|TYPESENSE)_/

export function strayEnvReads(source: string): string[] {
  return source.split('\n').filter(line => STRAY.test(line) && !/^\s*(?:\/\/|\*)/.test(line))
}

function files(dir: string): string[] {
  let out: string[] = []
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out = out.concat(files(full))
    else if (/\.(?:ts|tsx|js|mjs|stx)$/.test(name)) out.push(full)
  }
  return out
}

describe('no stray env reads', () => {
  it('application code reads MapsHQ settings only through config', () => {
    const offenders: string[] = []
    for (const dir of SCANNED) {
      let list: string[] = []
      try { list = files(join(ROOT, dir)) }
      catch { continue }
      for (const file of list) {
        for (const line of strayEnvReads(readFileSync(file, 'utf8')))
          offenders.push(`${file.slice(ROOT.length + 1)}: ${line.trim()}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('catches every way of reading the variable directly', () => {
    for (const line of ['const a = process.env.MAPS_ENGINE', 'process.env["TYPESENSE_API_KEY"]', 'Bun.env.MAPS_STORE_PATH', 'env.MAPS_BUILD_DIR'])
      expect(strayEnvReads(line)).toEqual([line])
    expect(strayEnvReads('// process.env.MAPS_ENGINE in a comment')).toEqual([])
    expect(strayEnvReads('config.mapshq.engine')).toEqual([])
  })
})
