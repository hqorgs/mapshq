import { describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import process from 'node:process'
import deps from '../../config/deps'

const ROOT = join(import.meta.dir, '../..')

/** `config/cloud.ts` as a deploy with this environment reads it: it looks at the environment once, when loaded. */
async function compute(env: Record<string, string>): Promise<{ runtimeVersion?: string, services: string[] }> {
  const script = `import { tsCloud } from './config/cloud'
    const c = tsCloud.infrastructure.compute
    console.log('RESULT' + JSON.stringify({ runtimeVersion: c.runtimeVersion, services: Object.keys(c.managedServices) }))`
  const run = Bun.spawn(['bun', '--no-env-file', '-e', script], { cwd: ROOT, stdout: 'pipe', stderr: 'pipe', env: { PATH: process.env.PATH!, HOME: process.env.HOME!, ...env } })
  const out = await new Response(run.stdout).text()
  expect(await run.exited).toBe(0)
  return JSON.parse(out.split('RESULT')[1]!)
}

describe('a restore host of MapsHQ\'s own (#95)', () => {
  it('gets the Bun the app is tested with', async () => {
    const own = await compute({ MAPS_RESTORE_HOST: '192.0.2.10' })
    expect(own.runtimeVersion).toBe(String(deps.dependencies?.bun))
    // An exact version: ts-cloud asks Bun's installer for `bun-v<version>`.
    expect(own.runtimeVersion).toMatch(/^\d+\.\d+\.\d+$/)
    expect(own.services).toContain('typesense')
    expect(own.services.length).toBeGreaterThan(1)
  }, 30_000)

  it('leaves the shared host\'s Bun to its owner', async () => {
    const shared = await compute({})
    expect(shared.runtimeVersion).toBeUndefined()
    expect(shared.services).toEqual(['typesense'])
  }, 30_000)
})
