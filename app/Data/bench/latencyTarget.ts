/**
 * What a B2 cell (#6) is measured against: a throwaway Typesense holding a
 * release (or made-up streets), searched through the production pipeline in
 * this process, and put in the state the cell names.
 *
 * - `warm`: other addresses are typed first, unmeasured.
 * - `cold`: the engine is stopped and started again on its data, and the
 *   Tier 2 files are dropped from the page cache. Once every document is back,
 *   the first request is measured.
 * - `importing`: warm, while a worker loads a shard beside it.
 */

import type { LoadQuery } from '../../Search/loadtest'
import type { StreetDocument } from '../../Search/StreetIndex'
import type { B2State, B2SystemSample } from './latency'
import { existsSync, readdirSync } from 'node:fs'
import { cpus } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { config } from '@stacksjs/config'
import { useTypesense } from '@stacksjs/search-engine'
import { AddressStore } from '../../Search/AddressStore'
import { runLoad } from '../../Search/loadtest'
import { streamStreetDocuments } from '../../Search/release'
import { suggestConfig } from '../../Search/runtime'
import { serverTiming, suggest } from '../../Search/suggest'
import { collectionName, TypesenseStreetIndex } from '../../Search/TypesenseStreetIndex'
import { BENCH_API_KEY, LocalTypesense } from './localTypesense'
import { evictFile } from './pageCache'
import { syntheticStreets } from './syntheticStreets'

/** Where the documents come from: a built release's directory, or this many made-up streets. */
export type B2Source = { release: string } | { docs: number }

export type ImportShardMessage = { type: 'start', port: number, source: B2Source, shards: number } | { type: 'stop' }
/** `ready` comes first: a message sent before the worker's modules have loaded can be lost. */
export type ImportShardReply = { type: 'ready' } | { type: 'importing' } | { type: 'stopped', documents: number } | { type: 'failed', message: string }

const RELEASE = 'bench_b2'
/** A refresh loads a release in this many shards (ADR 0001), one at a time. */
const IMPORT_SHARDS = 4

export async function* benchDocuments(source: B2Source): AsyncGenerator<StreetDocument> {
  yield* 'release' in source ? streamStreetDocuments(source.release) : syntheticStreets(source.docs)
}

/** Point the production search driver at the throwaway engine, before its first call. */
export function pointAtBenchEngine(port: number): void {
  config.searchEngine.typesense = { ...config.searchEngine.typesense, host: '127.0.0.1', port, protocol: 'http', apiKey: BENCH_API_KEY }
}

/** The whole machine's CPU in use since the last call, 0 to 100, over every core. */
function cpuMeter(): () => number {
  const read = (): { busy: number, all: number } => cpus().reduce((sum, { times }) => {
    const all = times.user + times.nice + times.sys + times.idle + times.irq
    return { busy: sum.busy + all - times.idle, all: sum.all + all }
  }, { busy: 0, all: 0 })
  let last = read()
  return () => {
    const now = read()
    const all = now.all - last.all
    const pct = all > 0 ? (now.busy - last.busy) / all * 100 : 0
    last = now
    return pct
  }
}

export class B2Target {
  private readonly cpu = cpuMeter()

  private importer: { worker: Worker, stopped: Promise<number> } | null = null

  private constructor(
    private readonly source: B2Source,
    private readonly engine: LocalTypesense,
    private readonly index: TypesenseStreetIndex,
    private readonly store: AddressStore | null,
    private readonly storeFiles: readonly string[],
    readonly documents: number,
  ) {}

  /** Whether house numbers are read from Tier 2: the release has stores. */
  get tier2(): boolean {
    return this.store !== null
  }

  static async open(source: B2Source, options: { dir: string, port: number }): Promise<B2Target> {
    const engine = new LocalTypesense(options.dir, options.port)
    pointAtBenchEngine(options.port)
    let store: AddressStore | null = null
    try {
      await engine.start()
      const index = new TypesenseStreetIndex(await useTypesense())
      await index.createRelease(RELEASE)
      const loaded = await index.import(RELEASE, benchDocuments(source))
      if (loaded.failed)
        throw new Error(`${loaded.failed} documents were refused, first: ${loaded.errors[0]}`)
      if (!loaded.imported)
        throw new Error('there are no documents to search')
      await index.activate(RELEASE)
      const dir = 'release' in source ? source.release : null
      const files = dir ? readdirSync(dir).filter(f => /^addr-[a-z]{2}\.sqlite$/.test(f)).map(f => join(dir, f)) : []
      const { workers, mmapBytes, timeoutMs } = config.mapshq.store
      store = files.length ? await AddressStore.open({ path: dir!, workers, mmapBytes, timeoutMs }) : null
      return new B2Target(source, engine, index, store, files, loaded.imported)
    }
    catch (error) {
      await store?.close()
      await engine.stop().catch(() => {})
      throw error
    }
  }

  /** One request through the pipeline, with its stage times as the API reports them. */
  readonly send = async (query: LoadQuery): Promise<{ status: number, serverTiming: string | null }> => {
    const { timings } = await suggest(
      { q: query.q, params: { limit: 5, ...(query.proximity ? { proximity: query.proximity } : {}), ...(query.countries ? { countries: query.countries } : {}) } },
      { index: this.index, store: this.store, release: RELEASE, attribution: () => '' },
      suggestConfig(),
    )
    return { status: 200, serverTiming: serverTiming(timings) }
  }

  /** Put the engine in `state`. `warmup` is typing no cell measures. */
  async enter(state: B2State, warmup: { queries: readonly LoadQuery[], rps: number, durationSec: number }): Promise<void> {
    if (state === 'cold') {
      await this.engine.restart('clean', async () => await this.engine.documentCount(collectionName(RELEASE)) === this.documents)
      for (const file of this.storeFiles) evictFile(file)
      return
    }
    await runLoad({ ...warmup, send: this.send })
    if (state === 'importing')
      await this.startImport()
  }

  private async startImport(): Promise<void> {
    const worker = new Worker(new URL('./import-shard.worker.ts', import.meta.url).href)
    const began = Promise.withResolvers<void>()
    const ended = Promise.withResolvers<number>()
    // Both can fail before anyone waits on them.
    ended.promise.catch(() => {})
    const fail = (message: string): void => {
      const error = new Error(`the import beside the searches failed: ${message}`)
      began.reject(error)
      ended.reject(error)
    }
    worker.onmessage = (event: MessageEvent<ImportShardReply>) => {
      if (event.data.type === 'ready') worker.postMessage({ type: 'start', port: this.engine.port, source: this.source, shards: IMPORT_SHARDS } satisfies ImportShardMessage)
      else if (event.data.type === 'importing') began.resolve()
      else if (event.data.type === 'stopped') ended.resolve(event.data.documents)
      else fail(event.data.message)
    }
    worker.onerror = event => fail(event.message || 'worker error')
    worker.addEventListener('close', () => fail('the worker ended'))
    this.importer = { worker, stopped: ended.promise }
    await began.promise
  }

  /** Leave the cell's state. Answers the documents imported beside it, or null when nothing was. */
  async leave(): Promise<number | null> {
    const importer = this.importer
    if (!importer)
      return null
    this.importer = null
    try {
      importer.worker.postMessage({ type: 'stop' } satisfies ImportShardMessage)
      return await importer.stopped
    }
    finally {
      importer.worker.terminate()
    }
  }

  readonly sampleSystem = async (): Promise<B2SystemSample> => {
    const metrics = await (await this.engine.call('GET', '/metrics.json')).json() as Record<string, string>
    return {
      engineRssMb: Number(metrics.typesense_memory_resident_bytes) / 1_048_576,
      pipelineRssMb: process.memoryUsage.rss() / 1_048_576,
      cpuPct: this.cpu(),
    }
  }

  async close(): Promise<void> {
    this.importer?.worker.terminate()
    this.importer = null
    await this.store?.close()
    await this.engine.stop()
  }
}

/** A release directory's problem, or null when it can be loaded. */
export function releaseProblem(dir: string): string | null {
  return existsSync(dir) ? null : `--release ${dir} does not exist`
}
