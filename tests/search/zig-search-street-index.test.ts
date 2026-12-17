import { afterAll, beforeAll } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ZigSearchStreetIndex } from '../../app/Search/ZigSearchStreetIndex'
import { streetIndexContract } from './street-index.contract'

/**
 * Runs MapsHQ's full unchanged `StreetIndex` conformance suite live against
 * a spawned `zig-search serve` instance, with isolated namespaces/prefixes per
 * test case so every contract test runs cleanly against the real engine.
 */
const ZIG_SEARCH_BIN = process.env.ZIG_SEARCH_BIN || '/Users/chris/Code/Libraries/zig-search/zig-out/bin/zig-search'

if (existsSync(ZIG_SEARCH_BIN)) {
  const port = 19_300 + Math.floor(Math.random() * 400)
  const adminKey = 'mapshq-contract-root-key'
  const url = `http://127.0.0.1:${port}`
  let dataDir = ''
  let proc: ReturnType<typeof Bun.spawn> | null = null
  let seq = 0

  beforeAll(async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'mapshq-zig-search-contract-'))
    proc = Bun.spawn([ZIG_SEARCH_BIN, 'serve', dataDir, '--host', '127.0.0.1', '--port', String(port), '--threads', '2', '--no-sync'], {
      env: { ...process.env, ZIG_SEARCH_ADMIN_KEY: adminKey },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${url}/health`)
        if (res.ok)
          return
      }
      catch {}
      await Bun.sleep(50)
    }
    throw new Error(`zig-search did not become healthy on ${url}`)
  }, 30_000)

  afterAll(async () => {
    if (proc) {
      try {
        proc.kill('SIGKILL')
      }
      catch {}
      await proc.exited.catch(() => {})
      proc = null
    }
    if (dataDir)
      rmSync(dataDir, { recursive: true, force: true })
  })

  streetIndexContract('ZigSearchStreetIndex', async () => {
    const id = ++seq
    return new ZigSearchStreetIndex({
      url,
      apiKey: adminKey,
      alias: `streets_${id}`,
      collectionPrefix: `s${id}_`,
    })
  })
}
