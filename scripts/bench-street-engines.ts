/**
 * Tier 1 engines side by side on a real release: the release gate's own
 * relevance checks (golden queries and the coverage round trip, every query
 * through `suggest`), run against one engine at a time.
 *
 * For each engine it reports the import time, the latency of every gate
 * search (p50, p95, max), the golden recall per country and class, the round
 * trip's top-1 and top-5 per country, and memory: this process's, the engine
 * process's (`--pid`) and, with `--cgroup`, the cgroup's (anonymous memory and
 * page cache, current and peak), sampled each second through the import and
 * the queries.
 *
 * Usage:
 *   bun scripts/bench-street-engines.ts --engine sqlite|typesense|sqlite-prefix --dir <release dir> [--sqlite-dir <dir>]
 *     [--start-engine <data dir>]
 *     [--pid <engine pid>] [--cgroup <cgroup dir>] [--reuse] [--out <file.json>] [--no-coverage]
 *
 * `--engine typesense` uses the TYPESENSE_* settings; give it the builder's
 * budget (MAPS_TYPESENSE_TIMEOUT_MS=10000), as the gate judges answers, not speed.
 *
 * `--engine sqlite-prefix` searches the release's index on disk. A release that has
 * none, or one in an older layout, gets one built beside it. `--start-engine` starts
 * a Typesense of its own on that directory.
 *
 * `--reuse` keeps the loaded release between runs (no drop at the end, no
 * import when it is already there), so the queries can be run again under a
 * memory limit without importing again.
 */

import type { StreetIndex } from '../app/Search/StreetIndex'
import type { ReleaseManifest } from '../app/Data/Manifest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { config } from '@stacksjs/config'
import { runCoverageQa } from '../app/Coverage/qa'
import { goldenCountries, goldenGate, summariseLatency, withReleaseSearch } from '../app/Data/Gate'
import { LocalTypesense } from '../app/Data/bench/localTypesense'
import { benchPrefixFile, pointAtBenchEngine } from '../app/Data/bench/latencyTarget'
import { SqlitePrefixStreetIndex } from '../app/Search/SqlitePrefixStreetIndex'
import { SqliteStreetIndex } from '../app/Search/SqliteStreetIndex'
import { GOLDEN_BASELINE } from '../app/Search/goldenSearch'
import { TypesenseStreetIndex } from '../app/Search/TypesenseStreetIndex'

const { values: args } = parseArgs({
  options: {
    'engine': { type: 'string' },
    'dir': { type: 'string' },
    'sqlite-dir': { type: 'string' },
    'start-engine': { type: 'string' },
    'pid': { type: 'string' },
    'cgroup': { type: 'string' },
    'reuse': { type: 'boolean', default: false },
    'out': { type: 'string' },
    'no-coverage': { type: 'boolean', default: false },
  },
})
if (!args.engine || !args.dir) throw new Error('--engine and --dir are required')
const dir = args.dir

interface MemorySample { at: number, phase: string, selfRss: number, selfAnon: number, engineRss?: number, engineAnon?: number, engineFile?: number, cgroupCurrent?: number, cgroupAnon?: number, cgroupFile?: number }

function procStatus(pid: number | string): Record<string, number> {
  const out: Record<string, number> = {}
  try {
    for (const line of readFileSync(`/proc/${pid}/status`, 'utf8').split('\n')) {
      const m = /^(VmRSS|VmHWM|RssAnon|RssFile|RssShmem):\s+(\d+) kB/.exec(line)
      if (m) out[m[1]!] = Number(m[2]) * 1024
    }
  }
  catch {}
  return out
}

function cgroupMemory(path: string): { current?: number, anon?: number, file?: number, peak?: number } {
  const read = (file: string): string | null => {
    try {
      return readFileSync(join(path, file), 'utf8')
    }
    catch {
      return null
    }
  }
  const stat = read('memory.stat') ?? ''
  const field = (name: string): number | undefined => {
    const m = new RegExp(`^${name} (\\d+)$`, 'm').exec(stat)
    return m ? Number(m[1]) : undefined
  }
  return { current: Number(read('memory.current') ?? Number.NaN), anon: field('anon'), file: field('file'), peak: Number(read('memory.peak') ?? Number.NaN) }
}

let phase = 'start'
const samples: MemorySample[] = []
const started = Date.now()
const sample = (): void => {
  const self = procStatus('self')
  const engine = args.pid ? procStatus(args.pid) : {}
  const cg = args.cgroup ? cgroupMemory(args.cgroup) : {}
  samples.push({
    at: Date.now() - started,
    phase,
    selfRss: self.VmRSS ?? 0,
    selfAnon: self.RssAnon ?? 0,
    ...(args.pid ? { engineRss: engine.VmRSS, engineAnon: engine.RssAnon, engineFile: engine.RssFile } : {}),
    ...(args.cgroup ? { cgroupCurrent: cg.current, cgroupAnon: cg.anon, cgroupFile: cg.file } : {}),
  })
}
const sampler = setInterval(sample, 1_000)

async function makeIndex(engine: string): Promise<StreetIndex> {
  switch (engine) {
    case 'sqlite':
      return new SqliteStreetIndex({ dir: args['sqlite-dir'] ?? join(dir, '..', 'tier1') })
    case 'typesense':
      return new TypesenseStreetIndex()
    case 'sqlite-prefix':
      return SqlitePrefixStreetIndex.open(await benchPrefixFile({ release: dir }, join(dir, '..', 'prefix')))
    default:
      throw new Error(`unknown engine ${engine}`)
  }
}

const START_PORT = 8199
const ownEngine = args.engine === 'typesense' && args['start-engine'] ? new LocalTypesense(args['start-engine'], START_PORT) : null
if (ownEngine) {
  pointAtBenchEngine(START_PORT)
  await ownEngine.start()
}
const base = await makeIndex(args.engine)
let importMs: number | null = null
let imported: number | null = null
let reused = false
/** The gate's index, timing the import and keeping the release with `--reuse`. */
const index = new Proxy(base, {
  get(target, key, receiver) {
    // The index on disk is one read-only file: the release is in it already.
    if (target instanceof SqlitePrefixStreetIndex && ['createRelease', 'activate', 'drop'].includes(String(key)))
      return async () => { phase = 'query' }
    if (target instanceof SqlitePrefixStreetIndex && key === 'import') {
      return async () => {
        imported = (await target.stats()).documents
        return { imported, failed: 0, errors: [] }
      }
    }
    if (key === 'createRelease') {
      return async (release: string) => {
        if ((args.reuse || imported !== null) && (await target.stats()).releases.includes(release)) {
          reused = true
          return
        }
        return target.createRelease(release)
      }
    }
    if (key === 'import') {
      return async (release: string, docs: Parameters<StreetIndex['import']>[1]) => {
        if (reused) {
          await target.activate(release)
          const documents = (await target.stats()).documents
          return { imported: documents, failed: 0, errors: [] }
        }
        phase = 'import'
        const t = performance.now()
        const result = await target.import(release, docs)
        importMs = performance.now() - t
        imported = result.imported
        phase = 'query'
        return result
      }
    }
    if (key === 'activate') {
      return async (release: string) => {
        await target.activate(release)
        phase = 'query'
      }
    }
    // Both sets of questions use one import.
    if (key === 'drop')
      return async () => {}
    return Reflect.get(target, key, receiver)
  },
}) as StreetIndex

const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as ReleaseManifest
const baseline = existsSync(GOLDEN_BASELINE) ? JSON.parse(readFileSync(GOLDEN_BASELINE, 'utf8')) : {}
sample()
const t0 = performance.now()
// Not `runGate`: it asks nothing of a release that fails an earlier check, as one built before a check existed does.
const release = `gate-${manifest.release}`
const timings: Array<{ q: string, ms: number }> = []
const countries = goldenCountries(manifest.countries, [])
const golden = await goldenGate({ index, dir, release, countries, thresholds: config.mapshq.golden.thresholds, baseline, tolerance: config.mapshq.golden.tolerance }, timings)
const coverage = args['no-coverage']
  ? null
  : await withReleaseSearch(index, release, dir, search => runCoverageQa({
      dir,
      release: manifest.release,
      countries: manifest.countries,
      search: (q, country) => search(q, { countries: [country] }),
      settings: config.mapshq.coverage.roundTrip,
    }), timings)
if (!args.reuse)
  await base.drop(release).catch(() => {})
const totalMs = performance.now() - t0
phase = 'end'
sample()
clearInterval(sampler)

const peak = (ph: string, key: keyof MemorySample): number | null => {
  const values = samples.filter(s => s.phase === ph).map(s => Number(s[key] ?? Number.NaN)).filter(Number.isFinite)
  return values.length ? Math.max(...values) : null
}
const keys: Array<keyof MemorySample> = ['selfRss', 'selfAnon', 'engineRss', 'engineAnon', 'engineFile', 'cgroupCurrent', 'cgroupAnon', 'cgroupFile']
const memory = Object.fromEntries(['import', 'query'].map(ph => [ph, Object.fromEntries(keys.map(k => [k, peak(ph, k)]).filter(([, v]) => v !== null))]))
const out = {
  engine: args.engine,
  release: manifest.release,
  reused,
  documents: imported,
  importSeconds: importMs === null ? null : Math.round(importMs / 100) / 10,
  totalSeconds: Math.round(totalMs / 100) / 10,
  fileBytes: base instanceof SqliteStreetIndex ? base.fileBytes(release) : undefined,
  latency: summariseLatency(base.engine, timings),
  golden: {
    verdict: golden.verdict,
    reports: golden.reports.map(r => ({ country: r.country, byClass: r.byClass, failures: r.failures.slice(0, 20) })),
  },
  coverage: coverage && (coverage as { countries: Array<{ code: string, roundTrip?: { variants?: Record<string, { queries: number, top1: number, top5: number }>, passed?: boolean, misses?: unknown[] } }>, flagged: string[] }).countries.map(c => ({ country: c.code, passed: c.roundTrip?.passed, variants: c.roundTrip?.variants, misses: c.roundTrip?.misses })),
  flagged: coverage?.flagged,
  memoryPeaks: memory,
  cgroupPeak: args.cgroup ? cgroupMemory(args.cgroup).peak : undefined,
  samples,
}
const json = JSON.stringify(out, null, 2)
if (args.out) writeFileSync(args.out, json)
console.log(JSON.stringify({ ...out, samples: samples.length, golden: out.golden.verdict, coverage: undefined }, null, 2))
await ownEngine?.stop()
process.exit(0)
