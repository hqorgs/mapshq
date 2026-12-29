/**
 * The machine `bench:swap` (#41) runs on: a throwaway Typesense, the API
 * server and the publish commands, each its own process as in production, on
 * their own ports and pointed at their own release pointer. `bench:checks` asks
 * a release its questions on the same stage.
 */

import type { Subprocess } from 'bun'
import type { LoadQuery } from '../../Search/loadtest'
import type { SwapAnswer, SwapStage } from './swap'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { path } from '@stacksjs/path'
import { failureReason } from '../../Search/loadtest'
import { collectionName } from '../../Search/TypesenseStreetIndex'
import { BENCH_API_KEY, LocalTypesense } from './localTypesense'

/** What production starts the API with (`sites.api.start`, config/cloud.ts). */
const API_SERVER = ['bun', '--smol', 'node_modules/@stacksjs/actions/dist/serve/api.js']
const REQUEST_TIMEOUT_MS = 30_000

export interface SwapStageOptions {
  /** Holds the engine's data, the pointer and the logs; the caller deletes it. */
  dir: string
  /** Where releases are, and are fetched to. */
  releases: string
  port: number
  /** A key the load is sent with. */
  key: string
}

export class LocalSwapStage implements SwapStage {
  private api?: Subprocess
  private readonly engine: LocalTypesense
  private readonly env: Record<string, string>
  readonly baseUrl: string
  /** Where the stage's own `maps:publish` records which release is live. */
  private readonly pointer: string

  constructor(private readonly options: SwapStageOptions) {
    this.engine = new LocalTypesense(join(options.dir, 'engine'), options.port + 1)
    this.baseUrl = `http://127.0.0.1:${options.port}`
    this.pointer = join(options.dir, 'current.json')
    this.env = {
      ...process.env as Record<string, string>,
      HOST: '127.0.0.1',
      PORT: String(options.port),
      PORT_API: String(options.port),
      MAPS_ENGINE: 'typesense',
      TYPESENSE_HOST: '127.0.0.1',
      TYPESENSE_PORT: String(options.port + 1),
      TYPESENSE_PROTOCOL: 'http',
      TYPESENSE_API_KEY: BENCH_API_KEY,
      MAPS_STORE_WORKERS: '1',
      MAPS_ARTIFACTS_PATH: options.releases,
      MAPS_RELEASE_POINTER: this.pointer,
      MAPS_STORE_PATH: join(options.dir, 'current'),
      MAPS_SLO_READINESS_URL: `${this.baseUrl}/api/health/ready`,
    }
  }

  /**
   * Take `release` live on an empty engine and start the API on it. `load`
   * skips the publish steps, for a trial build the gate refused: `maps:load`
   * runs on a development machine only.
   */
  async open(release: string, how: 'publish' | 'load' = 'publish'): Promise<void> {
    await this.engine.start()
    if (how === 'load')
      await this.buddy('maps:load', '--release', release)
    else
      await this.buddy('maps:publish', '--release', release, '--no-confirm')
    const log = Bun.file(join(this.options.dir, 'api.log'))
    // Its own process group, so closing the stage ends everything it started.
    this.api = Bun.spawn(API_SERVER, { cwd: path.projectPath(), env: this.env, stdout: log, stderr: log, detached: true })
    await this.serving(release, 120_000)
  }

  /** Until the API answers from `release` in full. */
  private async serving(release: string, timeoutMs: number): Promise<void> {
    const until = performance.now() + timeoutMs
    while (performance.now() < until) {
      if (this.api?.exitCode != null)
        throw new Error(`the API stopped with ${this.api.exitCode}:\n${this.tail('api.log')}`)
      const answer = await fetch(`${this.baseUrl}/api/health/data`, { signal: AbortSignal.timeout(5000) }).then(async r => r.ok ? await r.json() as { release?: string | null, serving?: string | null } : null).catch(() => null)
      if (answer?.release === release && !answer.serving)
        return
      await Bun.sleep(250)
    }
    throw new Error(`the API did not serve ${release} in ${timeoutMs / 1000} s:\n${this.tail('api.log')}`)
  }

  private tail(file: string): string {
    const full = join(this.options.dir, file)
    return existsSync(full) ? readFileSync(full, 'utf8').trim().split('\n').slice(-15).join('\n') : '(no output)'
  }

  /** What the API logged of requests it failed: the reason it gives its caller leaves out the cause. */
  failedRequests(): string[] {
    const log = join(this.options.dir, 'api.log')
    return existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(line => /"?error_cause"?/.test(line)) : []
  }

  private async buddy(...args: string[]): Promise<void> {
    const child = Bun.spawn(['./buddy', ...args], { cwd: path.projectPath(), env: this.env, stdout: 'pipe', stderr: 'pipe', detached: true })
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    if (code !== 0)
      throw new Error(`buddy ${args.join(' ')} exited with ${code}:\n${`${out}\n${err}`.trim().split('\n').slice(-15).join('\n')}`)
  }

  readonly send = async (query: LoadQuery): Promise<SwapAnswer> => {
    const url = new URL('/v1/suggest', this.baseUrl)
    url.searchParams.set('q', query.q)
    if (query.proximity)
      url.searchParams.set('proximity', `${query.proximity.lat},${query.proximity.lng}`)
    if (query.countries)
      url.searchParams.set('countries', query.countries.join(','))
    const res = await fetch(url, { headers: { 'X-MapsHQ-Key': this.options.key }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    const body = await res.text()
    return { status: res.status, release: res.headers.get('x-mapshq-release'), degraded: res.headers.get('x-mapshq-degraded') === '1', ...(res.ok ? {} : { reason: `${res.status} ${failureReason(body)}` }) }
  }

  readonly publish = async (release: string): Promise<void> => {
    await this.buddy('maps:publish', '--release', release)
  }

  readonly rollback = async (): Promise<void> => {
    await this.buddy('maps:rollback')
  }

  readonly killEngine = async (): Promise<void> => {
    const { release } = JSON.parse(readFileSync(this.pointer, 'utf8')) as { release: string }
    const documents = await this.engine.documentCount(collectionName(release))
    await this.engine.restart('crash', async () => await this.engine.documentCount(collectionName(release)) === documents)
    // Loaded is not serving: the API has to have found it again.
    for (const until = performance.now() + 120_000; performance.now() < until; await Bun.sleep(250)) {
      const answer = await this.send({ q: 'main street' }).catch(() => null)
      if (answer?.status === 200 && !answer.degraded)
        return
    }
    throw new Error('the engine is back but the API still answers without it')
  }

  async close(): Promise<void> {
    if (this.api && this.api.exitCode === null) {
      try { process.kill(-this.api.pid, 'SIGKILL') }
      catch {}
      await this.api.exited
    }
    await this.engine.stop()
  }
}
