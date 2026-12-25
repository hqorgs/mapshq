/**
 * What a B2 cell (#6) is measured against: a throwaway engine holding a
 * release (or made-up streets), searched through the production pipeline in
 * this process, and put in the state the cell names. The engine is Typesense,
 * the SQLite file of #224, or the index on disk that answers in degraded mode
 * (`sqlite-prefix`), which corrects one mistake a word. `disk-first` is that index with
 * Typesense behind it for the readings it finds nothing for.
 *
 * - `warm`: other addresses are typed first, unmeasured.
 * - `cold`: the engine is stopped and started again on its data, and the
 *   Tier 2 files are dropped from the page cache, with SQLite's own file. Once
 *   every document is back, the first request is measured.
 * - `importing`: warm, while a worker loads a shard beside it. Typesense only:
 *   the other two take a finished file and import nothing.
 */

import type { LoadQuery } from '../../Search/loadtest'
import type { StreetDocument, StreetIndex } from '../../Search/StreetIndex'
import type { B2State, B2SystemSample } from './latency'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { cpus } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { config } from '@stacksjs/config'
import { useTypesense } from '@stacksjs/search-engine'
import { AddressStore } from '../../Search/AddressStore'
import { DiskFirstStreetIndex } from '../../Search/DiskFirstStreetIndex'
import { runLoad } from '../../Search/loadtest'
import { streamStreetDocuments } from '../../Search/release'
import { suggestConfig } from '../../Search/runtime'
import { buildPrefixIndex, findPrefixIndexPath, prefixIndexFileName, SqlitePrefixStreetIndex } from '../../Search/SqlitePrefixStreetIndex'
import { SqliteStreetIndex, tier1FileName } from '../../Search/SqliteStreetIndex'
import { serverTiming, suggest } from '../../Search/suggest'
import { collectionName, TypesenseStreetIndex } from '../../Search/TypesenseStreetIndex'
import { WorkerPrefixStreetIndex } from '../../Search/WorkerPrefixStreetIndex'
import { BENCH_API_KEY, LocalTypesense } from './localTypesense'
import { evictFile } from './pageCache'
import { syntheticStreets } from './syntheticStreets'

/** Where the documents come from: a built release's directory, or this many made-up streets. */
export const B2_ENGINES = ['typesense', 'sqlite', 'sqlite-prefix', 'disk-first'] as const
export type B2Engine = typeof B2_ENGINES[number]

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

/** The engine under test: how it is stopped, started and weighed. */
interface BenchEngine {
  index: StreetIndex
  documents: number
  /** Start again on the same data; resolves once every document can be found. */
  restart: () => Promise<void>
  residentBytes: () => Promise<number>
  stop: () => Promise<void>
  /** Where a worker can import beside the searches, on an engine that imports while it serves. */
  importPort?: number
}

async function importInto(index: StreetIndex, source: B2Source): Promise<number> {
  await index.createRelease(RELEASE)
  const loaded = await index.import(RELEASE, benchDocuments(source))
  if (loaded.failed)
    throw new Error(`${loaded.failed} documents were refused, first: ${loaded.errors[0]}`)
  if (!loaded.imported)
    throw new Error('there are no documents to search')
  return loaded.imported
}

async function openTypesense(source: B2Source, options: { dir: string, port: number }): Promise<BenchEngine> {
  const engine = new LocalTypesense(options.dir, options.port)
  pointAtBenchEngine(options.port)
  try {
    await engine.start()
    const index = new TypesenseStreetIndex(await useTypesense())
    const documents = await importInto(index, source)
    await index.activate(RELEASE)
    return {
      index,
      documents,
      importPort: options.port,
      restart: async () => { await engine.restart('clean', async () => await engine.documentCount(collectionName(RELEASE)) === documents) },
      residentBytes: () => engine.residentBytes(),
      stop: () => engine.stop(),
    }
  }
  catch (error) {
    await engine.stop().catch(() => {})
    throw error
  }
}

/** The SQLite engine on the file the release ships, or on one imported here when it ships none. */
async function openSqlite(source: B2Source, options: { dir: string }): Promise<BenchEngine> {
  const { maxCandidates, candidates, cacheMb, buckets } = config.mapshq.sqlite
  const index = new SqliteStreetIndex({ dir: options.dir, maxCandidates, candidates, cacheMb, buckets })
  const shipped = 'release' in source ? readdirSync(source.release).find(f => /^tier1-.+\.sqlite$/.test(f)) : undefined
  const release = shipped ? shipped.slice('tier1-'.length, -'.sqlite'.length) : RELEASE
  try {
    const documents = shipped && 'release' in source
      ? (await index.adopt(release, join(source.release, shipped))).documents
      : await importInto(index, source)
    await index.activate(release)
    const file = join(options.dir, tier1FileName(release))
    return {
      index,
      documents,
      restart: async () => {
        index.close()
        evictFile(file)
        await index.activate(release)
      },
      // It has no process of its own: the search pipeline and the load generator are in this number too.
      residentBytes: async () => process.memoryUsage.rss(),
      stop: async () => index.close(),
    }
  }
  catch (error) {
    index.close()
    throw error
  }
}

/** The release's index on disk, when it is in the layout built today: an older one would be measured without what has been added since. */
function shippedPrefixFile(source: B2Source): string | null {
  const file = 'release' in source ? findPrefixIndexPath(source.release) : null
  if (!file)
    return null
  const index = SqlitePrefixStreetIndex.open(file)
  try {
    return index.inCurrentLayout ? file : null
  }
  finally {
    index.close()
  }
}

/** The index on disk to measure: the file the release ships, or one built in `dir` when it ships none or one in an older layout. */
export async function benchPrefixFile(source: B2Source, dir: string): Promise<string> {
  const shipped = shippedPrefixFile(source)
  if (shipped)
    return shipped
  mkdirSync(dir, { recursive: true })
  const file = join(dir, prefixIndexFileName(RELEASE))
  await buildPrefixIndex(file, benchDocuments(source), RELEASE)
  return file
}

/** The index on disk in its own workers, as the API opens it. */
async function openPrefix(source: B2Source, options: { dir: string }): Promise<BenchEngine> {
  const { prefixTimeoutMs, prefixWorkers } = config.mapshq.store
  const file = await benchPrefixFile(source, options.dir)
  const open = async (): Promise<WorkerPrefixStreetIndex> => {
    const index = new WorkerPrefixStreetIndex(file, RELEASE, prefixTimeoutMs, prefixWorkers)
    const health = await index.health()
    if (!health.ready) {
      index.close()
      throw new Error(`the index on disk did not open: ${health.detail}`)
    }
    return index
  }
  let index = await open()
  const { documents } = await index.stats()
  const engine: BenchEngine = {
    index,
    documents,
    restart: async () => {
      index.close()
      evictFile(file)
      engine.index = index = await open()
    },
    residentBytes: async () => process.memoryUsage.rss(),
    stop: async () => index.close(),
  }
  return engine
}

/** Both: the index on disk first, Typesense for what it does not find (#224). */
async function openDiskFirst(source: B2Source, options: { dir: string, port: number }): Promise<BenchEngine> {
  const main = await openTypesense(source, options)
  try {
    const disk = await openPrefix(source, { dir: `${options.dir}-disk` })
    const engine: BenchEngine = {
      index: new DiskFirstStreetIndex(disk.index, main.index),
      documents: main.documents,
      importPort: main.importPort,
      restart: async () => {
        await Promise.all([disk.restart(), main.restart()])
        engine.index = new DiskFirstStreetIndex(disk.index, main.index)
      },
      residentBytes: async () => await main.residentBytes() + await disk.residentBytes(),
      stop: async () => {
        await disk.stop()
        await main.stop()
      },
    }
    return engine
  }
  catch (error) {
    await main.stop().catch(() => {})
    throw error
  }
}

const OPEN: Record<B2Engine, (source: B2Source, options: { dir: string, port: number }) => Promise<BenchEngine>> = {
  'typesense': openTypesense,
  'sqlite': openSqlite,
  'sqlite-prefix': openPrefix,
  'disk-first': openDiskFirst,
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
    private readonly engine: BenchEngine,
    private readonly store: AddressStore | null,
    private readonly storeFiles: readonly string[],
  ) {}

  get documents(): number {
    return this.engine.documents
  }

  /** Whether house numbers are read from Tier 2: the release has stores. */
  get tier2(): boolean {
    return this.store !== null
  }

  static async open(source: B2Source, options: { dir: string, port: number, engine?: B2Engine }): Promise<B2Target> {
    const engine = await OPEN[options.engine ?? 'typesense'](source, options)
    let store: AddressStore | null = null
    try {
      const dir = 'release' in source ? source.release : null
      const files = dir ? readdirSync(dir).filter(f => /^addr-[a-z]{2}\.sqlite$/.test(f)).map(f => join(dir, f)) : []
      const { workers, mmapBytes, timeoutMs } = config.mapshq.store
      store = files.length ? await AddressStore.open({ path: dir!, workers, mmapBytes, timeoutMs }) : null
      return new B2Target(source, engine, store, files)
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
      { index: this.engine.index, store: this.store, release: RELEASE, attribution: () => '' },
      suggestConfig(),
    )
    return { status: 200, serverTiming: serverTiming(timings) }
  }

  /** Put the engine in `state`. `warmup` is typing no cell measures. */
  async enter(state: B2State, warmup: { queries: readonly LoadQuery[], rps: number, durationSec: number }): Promise<void> {
    if (state === 'cold') {
      await this.engine.restart()
      for (const file of this.storeFiles) evictFile(file)
      return
    }
    await runLoad({ ...warmup, send: this.send })
    if (state === 'importing')
      await this.startImport()
  }

  private async startImport(): Promise<void> {
    const port = this.engine.importPort
    if (port === undefined)
      throw new Error('this engine imports nothing while it serves')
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
      if (event.data.type === 'ready') worker.postMessage({ type: 'start', port, source: this.source, shards: IMPORT_SHARDS } satisfies ImportShardMessage)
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
    return {
      engineRssMb: await this.engine.residentBytes() / 1_048_576,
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
