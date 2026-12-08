// `buddy bench:tilequery`: server-side latency of `GET /v1/tilequery` (#168)
// against a live tiles Worker. Times `tilequery()`, everything the action does
// after parsing: TileJSON (kept), tile reads, decoding and the geometry query.
import process from 'node:process'
import { cpus, loadavg } from 'node:os'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { path } from '@stacksjs/path'
import { ExitCode } from '@stacksjs/types'
import { percentiles } from '../Data/bench/addressStore'
import { forgetEdgeTileJson } from '../Tiles/tilejson'
import { forgetQueryTiles, queryTileCacheStats } from '../Tiles/TileReader'
import { tilequery } from '../Tiles/tilequery'

interface Options { base: string, key: string, points: number, uncached: number, out: string }

/** Dense and sparse places, each a box about 2 km across. */
const AREAS: ReadonlyArray<{ name: string, lng: number, lat: number }> = [
  { name: 'New York, Midtown', lng: -73.9855, lat: 40.758 },
  { name: 'San Francisco, downtown', lng: -122.4064, lat: 37.7858 },
  { name: 'Oakland, Lake Merritt', lng: -122.2585, lat: 37.8025 },
  { name: 'Toronto, downtown', lng: -79.3832, lat: 43.6532 },
  { name: 'Mexico City, Centro', lng: -99.1332, lat: 19.4326 },
  { name: 'Paris, 1er', lng: 2.3417, lat: 48.8606 },
  { name: 'London, Westminster', lng: -0.1276, lat: 51.5072 },
  { name: 'Berlin, Mitte', lng: 13.405, lat: 52.52 },
  { name: 'Rural Iowa', lng: -93.6, lat: 42.03 },
]
const HALF_BOX = 0.01

/** A deterministic sequence, so two runs ask the same points. */
function random(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6D2B79F5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function points(count: number, seed: number): Array<{ lng: number, lat: number }> {
  const next = random(seed)
  return Array.from({ length: count }, (_, i) => {
    const area = AREAS[i % AREAS.length]!
    return { lng: area.lng + (next() * 2 - 1) * HALF_BOX, lat: area.lat + (next() * 2 - 1) * HALF_BOX }
  })
}

/** Time one query into `times` and return its feature count; a failure is noted in `failures` and not timed. */
async function timeQuery(times: number[], failures: string[], run: () => Promise<{ features: unknown[] }>): Promise<number> {
  const start = performance.now()
  try {
    const result = await run()
    times.push(performance.now() - start)
    return result.features.length
  }
  catch (error) {
    failures.push(error instanceof Error ? `${error.name}: ${error.message}` : String(error))
    return 0
  }
}

const ms = (v: number): string => v.toFixed(2)

export default defineCommand((cli) => {
  cli
    .command('bench:tilequery', 'Server-side latency of /v1/tilequery against a live tiles Worker')
    .option('--base <url>', 'Tiles origin (defaults to config tiles.baseUrl)', { default: '' })
    .option('--key <key>', 'Key to read tiles with (defaults to config tiles.query.key)', { default: '' })
    .option('--points <n>', 'Warm queries per kind of query, spread over the areas', { default: 1800 })
    .option('--uncached <n>', 'Queries with the in-process tile cache emptied before each', { default: 90 })
    .option('--out <file>', 'Report path', { default: 'docs/benchmarks/tilequery.md' })
    .action(async (options: Options) => {
      try {
        if (options.base)
          config.mapshq.tiles.baseUrl = options.base
        if (options.key)
          config.mapshq.tiles.query.key = options.key
        const base = String(config.mapshq.tiles.baseUrl)
        const count = Number(options.points)
        forgetEdgeTileJson()
        forgetQueryTiles()

        log.info(`Reading tiles from ${base}...`)
        const first = await tilequery({ lng: AREAS[0]!.lng, lat: AREAS[0]!.lat, radius: 0, limit: 5, dedupe: true })
        log.info(`Zoom ${first.zoom}, ${first.template}`)

        // Uncached: every request reads its tiles from the Worker (edge cache) and decodes them.
        const failures: string[] = []
        const timed = (into: number[], run: () => Promise<{ features: unknown[] }>): Promise<number> => timeQuery(into, failures, run)
        const uncachedTimes: number[] = []
        for (const p of points(Number(options.uncached), 7)) {
          forgetQueryTiles()
          await timed(uncachedTimes, () => tilequery({ ...p, radius: 50, limit: 5, dedupe: true }))
        }

        // Warm, one area at a time (a dense area's tiles take up to about 100 MB decoded,
        // so all areas at once would not fit the cache): read the tiles every query in the
        // area can reach, then time each kind of query there.
        const maxRadius = Number(config.mapshq.tiles.query.maxRadius) || 1000
        const kinds: Array<{ label: string, radius: number, layers?: string[], times: number[], features: number }> = [
          { label: 'radius 0', radius: 0, times: [], features: 0 },
          { label: 'radius 50 m', radius: 50, times: [], features: 0 },
          { label: 'radius 50 m, layers=transportation', radius: 50, layers: ['transportation'], times: [], features: 0 },
          { label: `radius ${maxRadius} m`, radius: maxRadius, times: [], features: 0 },
        ]
        let peakBytes = 0
        let evictions = 0
        const perArea = Math.max(1, Math.round(count / AREAS.length))
        for (const [a, area] of AREAS.entries()) {
          forgetQueryTiles()
          await tilequery({ ...area, radius: maxRadius + HALF_BOX * 111_320, limit: 1, dedupe: true })
          const next = random(a + 1)
          for (const kind of kinds) {
            for (let i = 0; i < perArea; i++) {
              const p = { lng: area.lng + (next() * 2 - 1) * HALF_BOX, lat: area.lat + (next() * 2 - 1) * HALF_BOX }
              kind.features += await timed(kind.times, () => tilequery({ ...p, radius: kind.radius, limit: 50, dedupe: true, ...(kind.layers ? { layers: kind.layers } : {}) }))
            }
          }
          const stats = await queryTileCacheStats()
          peakBytes = Math.max(peakBytes, stats.vsize)
          evictions += stats.evictions
          Bun.gc(true)
        }
        const rows = kinds.map(kind => ({ label: kind.label, stats: percentiles(kind.times), features: kind.features / Math.max(1, kind.times.length) }))
        const uncached = percentiles(uncachedTimes)
        const cacheLimit = Number(config.mapshq.tiles.query.cache.bytes)

        const report = [
          '# Tilequery latency',
          '',
          `Measured ${new Date().toISOString().slice(0, 10)} with \`buddy bench:tilequery --points ${count}\` (#168) on ${process.platform}/${process.arch}, ${cpus().length} cores, 1-minute load average ${loadavg()[0]!.toFixed(1)} at the end of the run, against \`${first.template}\` (zoom ${first.zoom}).`,
          '',
          `Times are server-side: \`tilequery()\`, everything \`GET /v1/tilequery\` does after parsing (the TileJSON is kept for its max-age), at random points in ${AREAS.length} areas about 2 km across: ${AREAS.map(a => a.name).join('; ')}. Warm rows read ${perArea} points per area and kind with \`limit=50\`, so every match is ranked.`,
          '',
          '## Verdict',
          '',
          `- Warm (tiles decoded and kept in process), the gate of p95 under 150 ms: **${rows.every(r => r.stats.p95 < 150) ? 'PASS' : 'FAIL'}**, worst p95 ${ms(Math.max(...rows.map(r => r.stats.p95)))} ms.`,
          `- Uncached (every tile read from the Worker's edge cache and decoded, radius 50 m): p50 ${ms(uncached.p50)} ms, p95 ${ms(uncached.p95)} ms, p99 ${ms(uncached.p99)} ms, from this machine; on the API box the edge is nearer.`,
          `- Decoded-tile cache: at most ${(peakBytes / 1048576).toFixed(1)} MB for one area's tiles, of the ${(cacheLimit / 1048576).toFixed(0)} MB limit; ${evictions} evictions during the warm runs.`,
          `- Failed requests: ${failures.length}${failures.length ? ` (${[...new Set(failures)].slice(0, 3).join('; ')})` : ''}.`,
          '',
          '## Warm',
          '',
          '| Query | p50 ms | p95 ms | p99 ms | max ms | features per answer |',
          '|---|---|---|---|---|---|',
          ...rows.map(r => `| ${r.label} | ${ms(r.stats.p50)} | ${ms(r.stats.p95)} | ${ms(r.stats.p99)} | ${ms(r.stats.max)} | ${r.features.toFixed(1)} |`),
          '',
          '## Uncached',
          '',
          '| Query | n | p50 ms | p95 ms | p99 ms | max ms |',
          '|---|---|---|---|---|---|',
          `| radius 50 m, tile cache emptied first | ${uncached.n} | ${ms(uncached.p50)} | ${ms(uncached.p95)} | ${ms(uncached.p99)} | ${ms(uncached.max)} |`,
          '',
        ].join('\n')
        await Bun.write(path.projectPath(options.out), report)
        log.success(`Wrote ${options.out}: warm p95 ${rows.map(r => ms(r.stats.p95)).join(' / ')} ms, uncached p95 ${ms(uncached.p95)} ms`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? (error.stack ?? error.message) : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
