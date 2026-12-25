import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { productionTypesenseFlags } from '../../app/Support/typesenseFlags'
import { tsCloud } from '../../config/cloud'

const ROOT = join(import.meta.dir, '../..')

describe('production\'s Typesense flags elsewhere (#6, #38)', () => {
  const flags = productionTypesenseFlags()

  it('gives every flag of config/cloud.ts but the two that guard the host', () => {
    const { typesense } = tsCloud.infrastructure!.compute!.managedServices as { typesense: { cacheNumEntries: number, flags: Record<string, unknown> } }
    const names = flags.map(f => f.replace(/^--/, '').split('=')[0]!)
    expect(names).toEqual(['cache-num-entries', ...Object.keys(typesense.flags)].filter(n => !n.endsWith('-used-max-percentage')))
    expect(flags).toContain('--enable-lazy-filter')
    expect(flags).toContain('--max-per-page=50')
    expect(flags).toContain(`--cache-num-entries=${typesense.cacheNumEntries}`)
  })

  it('prints them for the index build, on a machine without a .env', async () => {
    const run = Bun.spawn(['bun', '--no-env-file', 'scripts/typesense-flags.ts'], { cwd: ROOT, stdout: 'pipe', stderr: 'pipe', env: { PATH: process.env.PATH!, HOME: process.env.HOME! } })
    const [out, code] = await Promise.all([new Response(run.stdout).text(), run.exited])
    expect(code).toBe(0)
    expect(out.trim().split('\n')).toEqual(flags)
  }, 30_000) // It starts a Bun of its own, which takes over 5 s with nothing cached.

  it('starts both the benchmark\'s and the gate\'s engine with them', () => {
    expect(readFileSync(join(ROOT, 'app/Data/bench/localTypesense.ts'), 'utf8')).toContain('...productionTypesenseFlags()')
    expect(readFileSync(join(ROOT, 'scripts/index-build.sh'), 'utf8')).toContain('typesense-server "${ts_flags[@]}"')
  })
})
