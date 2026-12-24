import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * The npm packages as a customer gets them (#235): packed, installed into an
 * empty project and run by Node. Importing them from this repository proves
 * nothing, since Bun runs their TypeScript and finds one from the other.
 */
const ROOT = join(import.meta.dir, '..', '..')
const work = mkdtempSync(join(tmpdir(), 'mapshq-packed-'))
const app = join(work, 'app')

async function run(command: string[], cwd: string, options: { env?: Record<string, string>, stdin?: string } = {}): Promise<{ code: number, out: string, err: string }> {
  const child = Bun.spawn(command, { cwd, env: { ...process.env, ...options.env }, stdin: new Blob([options.stdin ?? '']), stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { code, out, err }
}

async function must(command: string[], cwd: string): Promise<void> {
  const { code, out, err } = await run(command, cwd)
  if (code !== 0)
    throw new Error(`${command.join(' ')} failed:\n${out}\n${err}`)
}

describe('the npm packages, packed and run in Node (#235)', () => {
  let api: ReturnType<typeof Bun.serve>
  let env: Record<string, string>

  beforeAll(async () => {
    await must(['bun', 'run', 'build:packages'], ROOT)
    for (const name of ['sdk', 'cli', 'mcp'])
      await must(['npm', 'pack', '--silent', '--pack-destination', work], join(ROOT, 'packages', name))
    mkdirSync(app)
    writeFileSync(join(app, 'package.json'), '{ "name": "customer", "private": true, "type": "module" }')
    const packed = readdirSync(work).filter(file => file.endsWith('.tgz')).map(file => join(work, file))
    expect(packed).toHaveLength(3)
    await must(['npm', 'install', '--no-audit', '--no-fund', '--offline', ...packed], app)
    api = Bun.serve({ port: 0, fetch: request => Response.json({ results: [{ id: 'mhq:test', text: new URL(request.url).pathname }] }) })
    env = { MAPSHQ_KEY: 'local-test', MAPSHQ_URL: api.url.origin }
  }, 180_000)

  afterAll(() => {
    void api?.stop(true)
    rmSync(work, { recursive: true, force: true })
  })

  it('imports and calls the SDK', async () => {
    writeFileSync(join(app, 'sdk.js'), `
      import { createClient, MapsHQError } from '@mapshq/sdk'
      const { results } = await createClient({ key: process.env.MAPSHQ_KEY, baseUrl: process.env.MAPSHQ_URL }).search({ q: 'a' })
      console.log(results[0].text, typeof MapsHQError)
    `)
    expect(await run(['node', 'sdk.js'], app, { env })).toEqual({ code: 0, out: '/v1/search function\n', err: '' })
  }, 30_000)

  it('runs the mapshq command', async () => {
    const help = await run([join(app, 'node_modules/.bin/mapshq'), '--help'], app)
    expect(help).toMatchObject({ code: 0, err: '' })
    expect(help.out).toContain('Usage: mapshq')
    const geocoded = await run([join(app, 'node_modules/.bin/mapshq'), 'geocode', 'Friedrichstrasse 10'], app, { env })
    expect(geocoded).toEqual({ code: 0, out: '/v1/search [mhq:test]\n', err: '' })
  }, 30_000)

  it('serves an MCP client over stdio, answering requests and no notification', async () => {
    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'ping' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'geocode', arguments: { query: 'Friedrichstrasse 10' } } },
    ]
    const served = await run([join(app, 'node_modules/.bin/mapshq-mcp')], app, { env, stdin: messages.map(message => `${JSON.stringify(message)}\n`).join('') })
    expect(served).toMatchObject({ code: 0, err: '' })
    const answers = served.out.trim().split('\n').map(line => JSON.parse(line))
    expect(answers.map(answer => answer.id)).toEqual([1, 2, 3])
    expect(answers[1].result).toEqual({})
    expect(answers[2].result.structuredContent.results[0].text).toBe('/v1/search')
  }, 30_000)
})
