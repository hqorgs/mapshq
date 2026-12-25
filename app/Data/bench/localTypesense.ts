/**
 * A throwaway local Typesense for the memory benchmarks (B1, #5; points of
 * interest, #145): the project's own `typesense-server` on a private port and
 * data directory, with production's flags, started empty and deleted when
 * stopped.
 */

import type { Subprocess } from 'bun'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { path } from '@stacksjs/path'
import { productionTypesenseFlags } from '../../Support/typesenseFlags'

export const BENCH_PORT = 8118
export const BENCH_API_KEY = 'bench-local-key'
const KEY = BENCH_API_KEY

/** The project's `typesense-server`, or the one on the PATH. */
function binary(): string {
  const local = path.projectPath('pantry/.bin/typesense-server')
  return existsSync(local) ? local : Bun.which('typesense-server') ?? local
}

/** Whether there is a `typesense-server` to start. */
export const hasLocalTypesense = (): boolean => existsSync(binary())

export class LocalTypesense {
  private proc?: Subprocess
  constructor(private readonly dir: string, readonly port = BENCH_PORT) {}

  /** Starts on an empty data directory. */
  async start(): Promise<void> {
    rmSync(this.dir, { recursive: true, force: true })
    mkdirSync(this.dir, { recursive: true })
    await this.launch(60_000)
  }

  private async launch(timeoutMs: number): Promise<void> {
    const proc = Bun.spawn([binary(), `--data-dir=${this.dir}`, `--api-key=${KEY}`, `--api-port=${this.port}`, `--peering-port=${this.port + 1}`, '--enable-cors=false', ...productionTypesenseFlags()], { stdout: 'ignore', stderr: 'ignore' })
    this.proc = proc
    const deadline = performance.now() + timeoutMs
    while (performance.now() < deadline) {
      if (proc.exitCode !== null) throw new Error(`Typesense exited ${proc.exitCode} while starting`)
      try { if ((await fetch(`http://127.0.0.1:${this.port}/health`)).ok) return }
      catch {}
      await Bun.sleep(100)
    }
    throw new Error(`Typesense did not become healthy in ${Math.round(timeoutMs / 1000)} s`)
  }

  private async halt(signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM'): Promise<void> {
    this.proc?.kill(signal)
    await this.proc?.exited
    this.proc = undefined
  }

  /**
   * Stops the server and starts it again on the data it holds: a clean stop,
   * or `kill -9` for a crash. Answers the milliseconds from process start to
   * the first time `ready` is true, which should make a real search: the
   * server can call itself healthy before a collection answers.
   */
  async restart(kind: 'clean' | 'crash', ready: () => Promise<boolean>, timeoutMs = 2 * 60 * 60_000): Promise<number> {
    await this.halt(kind === 'crash' ? 'SIGKILL' : 'SIGTERM')
    const started = performance.now()
    await this.launch(timeoutMs)
    while (!(await ready().catch(() => false))) {
      if (performance.now() - started > timeoutMs) throw new Error(`no search was answered after a ${kind} restart`)
      await Bun.sleep(100)
    }
    return performance.now() - started
  }

  /** Stops the server and deletes its data. */
  async stop(): Promise<void> {
    await this.halt()
    rmSync(this.dir, { recursive: true, force: true })
  }

  async call(method: string, url: string, body?: string): Promise<Response> {
    const res = await fetch(`http://127.0.0.1:${this.port}${url}`, { method, body, headers: { 'X-TYPESENSE-API-KEY': KEY, 'Content-Type': 'application/json' }, ...(method === 'GET' ? { signal: AbortSignal.timeout(60_000) } : {}) })
    if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`)
    return res
  }

  /**
   * Documents `collection` holds now. A restarted engine calls itself healthy
   * while it still replays its log, so wait for this to reach what was loaded
   * before the first search: in 30.2 a search takes a collection's read lock
   * twice, and a replayed import that asks for the write lock in between
   * stops both for good (seen on macOS).
   */
  async documentCount(collection: string): Promise<number> {
    return Number((await (await this.call('GET', `/collections/${collection}`)).json() as { num_documents: number }).num_documents)
  }

  /** `typesense_memory_active_bytes`, read after the allocator settles. */
  async activeBytes(): Promise<number> {
    await Bun.sleep(3000)
    const m = await (await this.call('GET', '/metrics.json')).json() as Record<string, string>
    return Number(m.typesense_memory_active_bytes)
  }

  /** `typesense_memory_resident_bytes`, read at once: what the box has to hold right now. */
  async residentBytes(): Promise<number> {
    const m = await (await this.call('GET', '/metrics.json')).json() as Record<string, string>
    return Number(m.typesense_memory_resident_bytes)
  }
}

/** Newline count of a file, streamed. */
export async function countLines(file: string): Promise<number> {
  let n = 0
  for await (const chunk of Bun.file(file).stream()) for (const b of chunk) if (b === 10) n++
  return n
}
