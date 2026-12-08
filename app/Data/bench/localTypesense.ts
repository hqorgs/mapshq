/**
 * A throwaway local Typesense for the memory benchmarks (B1, #5; points of
 * interest, #145): the project's own `typesense-server` on a private port and
 * data directory, started empty and deleted when stopped.
 */

import type { Subprocess } from 'bun'
import { mkdirSync, rmSync } from 'node:fs'
import { path } from '@stacksjs/path'

export const BENCH_PORT = 8118
export const BENCH_API_KEY = 'bench-local-key'
const KEY = BENCH_API_KEY

export class LocalTypesense {
  private proc?: Subprocess
  constructor(private readonly dir: string, readonly port = BENCH_PORT) {}

  async start(): Promise<void> {
    rmSync(this.dir, { recursive: true, force: true })
    mkdirSync(this.dir, { recursive: true })
    this.proc = Bun.spawn([path.projectPath('pantry/.bin/typesense-server'), `--data-dir=${this.dir}`, `--api-key=${KEY}`, `--api-port=${this.port}`, `--peering-port=${this.port + 1}`, '--enable-cors=false'], { stdout: 'ignore', stderr: 'ignore' })
    for (let i = 0; i < 120; i++) {
      try { if ((await fetch(`http://127.0.0.1:${this.port}/health`)).ok) return }
      catch {}
      await Bun.sleep(500)
    }
    throw new Error('Typesense did not become healthy')
  }

  async stop(): Promise<void> {
    this.proc?.kill()
    await this.proc?.exited
    rmSync(this.dir, { recursive: true, force: true })
  }

  async call(method: string, url: string, body?: string): Promise<Response> {
    const res = await fetch(`http://127.0.0.1:${this.port}${url}`, { method, body, headers: { 'X-TYPESENSE-API-KEY': KEY, 'Content-Type': 'application/json' } })
    if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`)
    return res
  }

  /** `typesense_memory_active_bytes`, read after the allocator settles. */
  async activeBytes(): Promise<number> {
    await Bun.sleep(3000)
    const m = await (await this.call('GET', '/metrics.json')).json() as Record<string, string>
    return Number(m.typesense_memory_active_bytes)
  }
}

/** Newline count of a file, streamed. */
export async function countLines(file: string): Promise<number> {
  let n = 0
  for await (const chunk of Bun.file(file).stream()) for (const b of chunk) if (b === 10) n++
  return n
}
