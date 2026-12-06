// `buddy bench:address-store`: benchmark B5 (#8). Builds the Tier 2 store for
// one country from Overture with the production builder, then measures its
// size and hot, cold and partly cached lookup latency.
import type { StagedAddressRow } from '../Search/tier2/build'
import type { B5Report, Confidence, LatencyRow } from '../Data/bench/addressStore'
import { Database } from 'bun:sqlite'
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { path } from '@stacksjs/path'
import { ExitCode } from '@stacksjs/types'
import { confidenceOf, extractCountsSql, extractSql, keyRowsSql, keysSql, percentiles, renderReport, stagingSql } from '../Data/bench/addressStore'
import { evictFile, residentFraction } from '../Data/bench/pageCache'
import { duckdbExec, duckdbRows } from '../Data/duckdb'
import { StreetIdRegistry } from '../Data/StreetKey'
import { AddressStore } from '../Search/AddressStore'
import { lagMonitor } from '../Search/EventLoopLag'
import { buildAddressStore, groupStagedRows, manifestFileName, stagedRowsSql, storeFileName } from '../Search/tier2/build'
import { decodeStreet, entryCount, findHouseNumber, headerLength, scanHouseNumber } from '../Search/tier2/codec'
import { freshWriter } from '../Data/sink'

interface Options { release: string, country: string, lookups: number, cold: number, rebuild: boolean, keep: boolean, out: string }

const CACHE = (): string => path.projectPath('storage/framework/cache/tier2')
const VM_PAGE = process.platform === 'darwin' && process.arch === 'arm64' ? 16384 : 4096

/** Overture extract, street keys and staging Parquet, then the store. Large intermediates are deleted as soon as they are used. */
async function prepare(options: Options): Promise<{ store: string, rows: number, unkeyable: number, verified: number }> {
  const cc = options.country.toLowerCase()
  const dir = CACHE()
  mkdirSync(dir, { recursive: true })
  const extract = `${dir}/overture-${cc}.parquet`
  const store = `${dir}/${storeFileName(cc)}`
  if (!existsSync(extract)) {
    log.info(`Extracting ${options.country} from Overture ${options.release} (reads the needed columns of every file)...`)
    await duckdbExec(`${extractSql(options.release, options.country, extract)};`, { s3: true })
  }
  const [counts] = await Array.fromAsync(duckdbRows<{ rows: number, unkeyable: number }>(extractCountsSql(extract)))
  if (existsSync(store) && existsSync(`${dir}/${manifestFileName(cc)}`) && !options.rebuild) {
    log.info(`Reusing ${store} (pass --rebuild to build it again)`)
    return { store, rows: Number(counts!.rows), unkeyable: Number(counts!.unkeyable), verified: 0 }
  }

  const keys = `${dir}/keys-${cc}.parquet`
  const map = `${dir}/keys-${cc}.csv`
  const staging = `${dir}/staging-${cc}.parquet`
  try {
    log.info('Computing street ids with the shared street key...')
    await duckdbExec(`${keysSql(extract, keys)};`)
    const registry = new StreetIdRegistry()
    const writer = freshWriter(map)
    writer.write('k,street_id\n')
    for await (const row of duckdbRows<{ k: number, region: string, locality: string, street: string }>(keyRowsSql(keys)))
      writer.write(`${row.k},${registry.add({ country: options.country, region: row.region, locality: row.locality, street: row.street })}\n`)
    await writer.end()
    log.info(`${registry.size.toLocaleString()} distinct street ids, no collisions. Staging...`)
    await duckdbExec(`${stagingSql(extract, keys, map, staging)};`)
    rmSync(map, { force: true })
    rmSync(keys, { force: true })

    log.info('Building the store (with the lossless round-trip check)...')
    const result = await buildAddressStore(groupStagedRows(duckdbRows<StagedAddressRow>(stagedRowsSql(staging))), {
      outDir: dir,
      shard: cc,
      release: options.release,
      verify: true,
      onProgress: (s, a) => log.info(`  ${s.toLocaleString()} streets, ${a.toLocaleString()} addresses`),
      progressEvery: 250_000,
    })
    log.info(`Built ${result.path}: ${(result.manifest.bytes / result.manifest.addresses).toFixed(2)} bytes per address`)
    return { store, rows: Number(counts!.rows), unkeyable: Number(counts!.unkeyable), verified: result.verified }
  }
  finally {
    for (const f of [map, keys, staging]) rmSync(f, { force: true })
  }
}

interface Probe { id: bigint, houseNumber: string }

/** Lookups drawn uniformly over addresses: 90% existing numbers, 10% absent ones. */
function sample(db: Database, n: number): { probes: Probe[], sizes: number[], headerBytes: number, blobBytes: number, overflowPerLookup: number } {
  const ids: bigint[] = []
  const counts: number[] = []
  const sizes: number[] = []
  let headerBytes = 0
  let blobBytes = 0
  for (const row of db.query('SELECT id, hn FROM street').iterate() as IterableIterator<{ id: bigint, hn: Uint8Array }>) {
    ids.push(row.id)
    counts.push(entryCount(row.hn))
    sizes.push(row.hn.length)
    headerBytes += headerLength(row.hn)
    blobBytes += row.hn.length
  }
  const cumulative = new Float64Array(counts.length)
  let total = 0
  counts.forEach((c, i) => { total += c; cumulative[i] = total })
  const pick = (): number => {
    const x = Math.random() * total
    let lo = 0
    let hi = cumulative.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (cumulative[mid]! <= x) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const get = db.query('SELECT hn FROM street WHERE id = ?')
  const probes: Probe[] = []
  // A blob of b bytes on a 4 KiB page spills about (b - 4061) / 4092 overflow pages.
  let overflow = 0
  for (let i = 0; i < n; i++) {
    const s = pick()
    const { entries } = decodeStreet((get.get(ids[s]!) as { hn: Uint8Array }).hn)
    overflow += Math.max(0, Math.ceil((sizes[s]! - 4061) / 4092))
    if (Math.random() < 0.9) {
      probes.push({ id: ids[s]!, houseNumber: entries[Math.floor(Math.random() * entries.length)]!.houseNumber })
    }
    else {
      const max = entries.at(-1)!.number + 10
      let num = 1 + Math.floor(Math.random() * max)
      while (entries.some(e => e.number === num)) num++
      probes.push({ id: ids[s]!, houseNumber: String(num) })
    }
  }
  return { probes, sizes, headerBytes, blobBytes, overflowPerLookup: overflow / n }
}

function openStore(file: string): Database {
  const db = new Database(file, { readonly: true, safeIntegers: true })
  db.run('PRAGMA mmap_size = 0')
  return db
}

/** Run `probes` and return per-lookup milliseconds. */
function timeLookups(db: Database, probes: Probe[], mode: 'decode' | 'scan' = 'decode', before?: (i: number) => void, tally?: Record<Confidence, number>): Float64Array {
  const get = db.query('SELECT hn FROM street WHERE id = ?')
  const out = new Float64Array(probes.length)
  for (let i = 0; i < probes.length; i++) {
    before?.(i)
    const p = probes[i]!
    const t = performance.now()
    const row = get.get(p.id) as { hn: Uint8Array }
    const match = mode === 'decode' ? findHouseNumber(decodeStreet(row.hn), p.houseNumber) : scanHouseNumber(row.hn, p.houseNumber)
    const conf = confidenceOf(match, p.houseNumber)
    out[i] = performance.now() - t
    if (tally) tally[conf]++
  }
  return out
}

/** Evict the file, then read back a random share of its VM pages. Returns the resident share. */
function warmShare(file: string, share: number): number {
  evictFile(file)
  if (share <= 0) return residentFraction(file)
  const fd = openSync(file, 'r')
  try {
    const pages = Math.ceil(fstatSync(fd).size / VM_PAGE)
    const buf = new Uint8Array(1)
    for (let p = 0; p < pages; p++) if (Math.random() < share) readSync(fd, buf, 0, 1, p * VM_PAGE)
  }
  finally {
    closeSync(fd)
  }
  return residentFraction(file)
}

/** A raw 4 KiB read at a random page just after evicting the file: the device cost of one miss. */
function deviceLatency(file: string, n: number): Float64Array {
  const fd = openSync(file, 'r')
  const out = new Float64Array(n)
  try {
    const pages = Math.floor(fstatSync(fd).size / 4096)
    const buf = new Uint8Array(4096)
    for (let i = 0; i < n; i++) {
      evictFile(file)
      const offset = Math.floor(Math.random() * pages) * 4096
      const t = performance.now()
      readSync(fd, buf, 0, 4096, offset)
      out[i] = performance.now() - t
    }
  }
  finally {
    closeSync(fd)
  }
  return out
}

async function eventLoop(file: string, probes: Probe[], share: number): Promise<B5Report['loop']> {
  const lookupsPerRequest = 5
  const burst = 50
  const rounds = 40
  const requests: Probe[][] = []
  for (let i = 0; i < burst * rounds; i++) requests.push(probes.slice((i * lookupsPerRequest) % (probes.length - lookupsPerRequest), (i * lookupsPerRequest) % (probes.length - lookupsPerRequest) + lookupsPerRequest))

  // Main thread: each request is a macrotask doing its lookups synchronously.
  const db = openStore(file)
  const get = db.query('SELECT hn FROM street WHERE id = ?')
  const resident = warmShare(file, share)
  // Collect the previous phase's garbage first, so neither side pays for it.
  Bun.gc(true)
  let monitor = lagMonitor()
  for (let r = 0; r < rounds; r++) {
    await Promise.all(requests.slice(r * burst, (r + 1) * burst).map(req => new Promise<void>(resolve => setImmediate(() => {
      for (const p of req) findHouseNumber(decodeStreet((get.get(p.id) as { hn: Uint8Array }).hn), p.houseNumber)
      resolve()
    }))))
  }
  const main = monitor.stop()
  db.close()

  // Worker pool: the same requests through AddressStore.
  const store = await AddressStore.open({ path: file, workers: 2, timeoutMs: 1000, mmapBytes: 0, verifyManifest: true })
  warmShare(file, share)
  Bun.gc(true)
  monitor = lagMonitor()
  for (let r = 0; r < rounds; r++)
    await Promise.all(requests.slice(r * burst, (r + 1) * burst).map(req => store.lookupStreets(req.map(p => p.id), { houseNumbers: req.map(p => p.houseNumber) })))
  const worker = monitor.stop()
  await store.close()
  return { mainMaxMs: main.maxMs, mainP99Ms: main.p99Ms, workerMaxMs: worker.maxMs, workerP99Ms: worker.p99Ms, requests: burst * rounds, lookupsPerRequest, resident }
}

export default defineCommand((cli) => {
  cli
    .command('bench:address-store', 'Benchmark B5: Tier 2 house-number store size and lookup latency')
    .option('--release <release>', 'Overture release id', { default: '2026-11-18.0' })
    .option('--country <code>', 'Country to build (ISO alpha-2)', { default: 'FR' })
    .option('--lookups <n>', 'Hot lookups to time', { default: 100000 })
    .option('--cold <n>', 'Cold lookups to time (each after evicting the file)', { default: 2000 })
    .option('--rebuild', 'Build the store again even if it exists', { default: false })
    .option('--keep', 'Keep the store and extract afterwards', { default: false })
    .option('--out <file>', 'Report path', { default: 'docs/benchmarks/b5.md' })
    .action(async (options: Options) => {
      try {
        options.country = options.country.toUpperCase()
        const lookups = Number(options.lookups)
        const cold = Number(options.cold)
        const { store, rows, unkeyable, verified } = await prepare(options)
        const manifest = JSON.parse(readFileSync(`${CACHE()}/${manifestFileName(options.country.toLowerCase())}`, 'utf8'))

        log.info('Sampling lookups and reading page statistics...')
        let db = openStore(store)
        const { probes, sizes, headerBytes, blobBytes, overflowPerLookup } = sample(db, lookups)
        const pageRows = db.query('SELECT pagetype, count(*) AS n FROM dbstat GROUP BY pagetype').all() as Array<{ pagetype: string, n: bigint }>
        const pages = Object.fromEntries(pageRows.map(p => [p.pagetype, Number(p.n)]))
        db.close()

        log.info(`Hot: ${lookups.toLocaleString()} lookups...`)
        db = openStore(store)
        timeLookups(db, probes)
        const confidence: Record<Confidence, number> = { rooftop: 0, interpolated: 0, street: 0 }
        const hot = percentiles(timeLookups(db, probes, 'decode', undefined, confidence))
        const hotScan = percentiles(timeLookups(db, probes, 'scan'))
        db.close()

        log.info('Partly cached...')
        const partial: LatencyRow[] = []
        for (const share of [0.9, 0.75, 0.5, 0.25]) {
          db = openStore(store)
          const slice = probes.slice(0, 3000)
          timeLookups(db, probes.slice(-200)) // interior pages into SQLite's cache
          let resident = 0
          let cycles = 0
          const times = timeLookups(db, slice, 'decode', (i) => {
            if (i % 300 === 0) {
              resident += warmShare(store, share)
              cycles++
            }
          })
          db.close()
          partial.push({ label: `${Math.round(share * 100)}% of pages warmed`, resident: resident / cycles, stats: percentiles(times) })
        }

        log.info(`Cold: ${cold.toLocaleString()} lookups, evicting the file before each...`)
        db = openStore(store)
        timeLookups(db, probes.slice(-200))
        const coldTimes = timeLookups(db, probes.slice(0, cold), 'decode', () => evictFile(store))
        db.close()
        evictFile(store)
        db = openStore(store)
        const coldFirst = timeLookups(db, probes.slice(0, 1))[0]!
        db.close()

        const device = percentiles(deviceLatency(store, 500))

        log.info('Event loop: main thread versus worker pool...')
        const loop = await eventLoop(store, probes, 0.5)

        let quick = { quickCheck: manifest.quickCheck as string, quickCheckMs: manifest.quickCheckMs as number }
        if (!verified) {
          db = openStore(store)
          const t = performance.now()
          quick = { quickCheck: (db.query('PRAGMA quick_check').get() as { quick_check: string }).quick_check, quickCheckMs: Math.round(performance.now() - t) }
          db.close()
        }

        const report: B5Report = {
          release: options.release,
          country: options.country,
          measuredAt: new Date().toISOString().slice(0, 10),
          platform: `${process.platform}/${process.arch}, ${cpus().length} cores, local SSD, 1-minute load average ${loadavg()[0]!.toFixed(1)} at the end of the run`,
          extractRows: rows,
          unkeyable,
          manifest: { bytes: manifest.bytes, streets: manifest.streets, addresses: manifest.addresses, sources: manifest.sources.length, pageSize: manifest.pageSize, ...quick },
          blobBytes,
          headerBytes,
          blobSizes: percentiles(sizes),
          pages: { internal: pages.internal ?? 0, leaf: pages.leaf ?? 0, overflow: pages.overflow ?? 0 },
          verified: verified || manifest.addresses,
          confidence,
          hot,
          hotScan,
          cold: percentiles(coldTimes),
          partial,
          coldFirst,
          device,
          loop,
          overflowPagesPerLookup: overflowPerLookup,
          command: `buddy bench:address-store --country ${options.country} --lookups ${lookups}`,
        }
        await Bun.write(path.projectPath(options.out), renderReport(report))
        log.success(`Wrote ${options.out}: ${(manifest.bytes / manifest.addresses).toFixed(2)} bytes per address, hot p95 ${hot.p95.toFixed(3)} ms, cold p95 ${percentiles(coldTimes).p95.toFixed(3)} ms`)
        if (!options.keep) {
          for (const f of [store, `${CACHE()}/${manifestFileName(options.country.toLowerCase())}`]) rmSync(f, { force: true })
        }
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? (error.stack ?? error.message) : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
