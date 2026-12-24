// `buddy bench:refresh`: Benchmark B4 (#7) refresh cycles, memory returned
// after collection drops, and clean/crash cold-start restart timing.
import type { B4Mode, B4RestartSample } from '../Data/bench/refresh'
import type { StreetDocument } from '../Search/StreetIndex'
import { existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { useTypesense } from '@stacksjs/search-engine'
import { ExitCode } from '@stacksjs/types'
import { BENCH_API_KEY, BENCH_PORT, LocalTypesense } from '../Data/bench/localTypesense'
import { B4_MODES, formatB4Markdown, judgeB4, runRefreshCycles } from '../Data/bench/refresh'
import { syntheticStreets } from '../Data/bench/syntheticStreets'
import { streamStreetDocuments } from '../Search/release'
import { collectionName, TypesenseStreetIndex } from '../Search/TypesenseStreetIndex'

interface Options {
  mode: string
  shards: string
  cycles: string
  settleSec: string
  release?: string
  docs: string
  maxPeakGb: string
  out?: string
  json?: boolean
}

/** The shard a document belongs to, spread evenly whatever order the source is in. */
const inShard = (position: number, shard: number, shards: number): boolean => position % shards === shard

/** One shard of the documents a run loads: a real release's, or made-up streets. */
async function* shardDocuments(options: { release?: string, docs: number, shard: number, shards: number }): AsyncGenerator<StreetDocument> {
  let position = 0
  for await (const doc of options.release ? streamStreetDocuments(options.release) : syntheticStreets(options.docs)) {
    if (inShard(position++, options.shard, options.shards))
      yield doc
  }
}

export default defineCommand((cli) => {
  cli
    .command('bench:refresh', 'Run Benchmark B4 refresh cycles and restart timing against Typesense (#7)')
    .option('--mode <mode>', `Swap strategy: ${B4_MODES.join(', ')}`, { default: 'sharded' })
    .option('--shards <n>', 'Number of shards when --mode sharded (4 to 6)', { default: '4' })
    .option('--cycles <n>', 'Number of consecutive swap-and-drop cycles', { default: '10' })
    .option('--settle-sec <s>', 'Seconds to wait after dropping an old collection before reading settled RSS', { default: '5' })
    .option('--release <dir>', 'A built release directory to load; without one, made-up streets')
    .option('--docs <n>', 'How many made-up streets to load, across all shards', { default: '2000' })
    .option('--max-peak-gb <gb>', 'Peak RSS ceiling in GB', { default: '13' })
    .option('--out <file>', 'Write Markdown summary to a file')
    .option('--json', 'Emit JSON report')
    .action(async (options: Options) => {
      const mode = options.mode as B4Mode
      if (!B4_MODES.includes(mode)) {
        log.error(`invalid --mode ${options.mode}; expected one of ${B4_MODES.join(', ')}`)
        process.exitCode = ExitCode.FatalError
        return
      }

      const shards = Number(options.shards)
      const cycles = Number(options.cycles)
      const settleMs = Math.max(0, Number(options.settleSec) * 1000)
      const maxPeakGb = Number(options.maxPeakGb)
      const workDir = join(tmpdir(), `mapshq-b4-${Date.now()}`)
      const port = BENCH_PORT + 2
      const engine = new LocalTypesense(workDir, port)
      const aliasPrefix = 'bench_b4'

      try {
        if (options.release && !existsSync(options.release))
          throw new Error(`--release ${options.release} does not exist`)
        const docs = Number(options.docs)
        if (!options.release && !(docs >= shards))
          throw new Error(`--docs ${options.docs} is fewer than one street per shard`)
        // The production index and importer, pointed at the throwaway server before the first call.
        config.searchEngine.typesense = { ...config.searchEngine.typesense, host: '127.0.0.1', port, protocol: 'http', apiKey: BENCH_API_KEY }
        const index = new TypesenseStreetIndex(await useTypesense())
        const shardCount = mode === 'whole' ? 1 : shards
        await engine.start()

        const samples = await runRefreshCycles({
          mode,
          shards,
          cycles,
          aliasPrefix,
          onCycle: (sofar) => {
            const { cycle, durationMs, peakBytes } = sofar.at(-1)!
            if (!options.json)
              log.info(`cycle ${cycle} of ${cycles}: ${Math.round(durationMs / 1000)} s, peak ${(peakBytes / 1e9).toFixed(2)} GB`)
            if (options.out)
              writeFileSync(options.out, `${formatB4Markdown(sofar, judgeB4(sofar, { maxPeakGb }))}\n`)
          },
          driver: {
            readMemoryBytes: () => engine.residentBytes(),
            createAndImport: async (release, shard) => {
              await index.createRelease(release)
              const result = await index.import(release, shardDocuments({ release: options.release, docs, shard, shards: shardCount }))
              if (result.failed)
                throw new Error(`${result.failed} documents were refused, first: ${result.errors[0]}`)
              if (!result.imported)
                throw new Error(`shard ${shard} has no documents`)
            },
            swapAlias: async (alias, release) => {
              await engine.call('PUT', `/aliases/${alias}`, JSON.stringify({ collection_name: collectionName(release) }))
            },
            dropCollection: release => index.drop(release),
            waitSettle: settleMs > 0 ? () => Bun.sleep(settleMs) : undefined,
          },
        })

        // The same server on the same data: every shard has to answer a search before a restart is over.
        const search = async (shard: number): Promise<number> => {
          const res = await engine.call('GET', `/collections/${aliasPrefix}_s${shard}/documents/search?q=*&query_by=name&per_page=1`)
          return Number((await res.json() as { found?: number }).found ?? 0)
        }
        const everyShard = Array.from({ length: shardCount }, (_, shard) => shard)
        const documents = (await Promise.all(everyShard.map(search))).reduce((sum, n) => sum + n, 0)
        const counted = async (): Promise<number> => (await Promise.all(everyShard.map(shard => engine.documentCount(`${aliasPrefix}_s${shard}`)))).reduce((sum, n) => sum + n, 0)
        const answers = async (): Promise<boolean> => await counted() === documents && (await Promise.all(everyShard.map(search))).reduce((sum, n) => sum + n, 0) === documents
        const restarts: B4RestartSample[] = []
        for (const kind of ['clean', 'crash'] as const) {
          const durationMs = Math.round(await engine.restart(kind, answers))
          restarts.push({ kind, documents, durationMs, readyAfterMinutes: Number((durationMs / 60_000).toFixed(4)) })
        }

        const verdict = judgeB4(samples, { maxPeakGb })
        const markdown = formatB4Markdown(samples, verdict, restarts)

        if (options.out)
          writeFileSync(options.out, `${markdown}\n`)
        if (options.json) {
          console.log(JSON.stringify({ samples, verdict, restarts }, null, 2))
        }
        else {
          log.info(markdown)
          for (const reason of verdict.reasons)
            log.error(reason)
        }
        process.exitCode = verdict.passed ? ExitCode.Success : ExitCode.FatalError
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
      finally {
        await engine.stop().catch(() => {})
      }
    })
})
