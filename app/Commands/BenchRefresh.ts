// `buddy bench:refresh`: Benchmark B4 (#7) refresh cycles, memory returned
// after collection drops, and clean/crash cold-start restart timing.
import type { B4Mode, B4RestartSample } from '../Data/bench/refresh'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { path } from '@stacksjs/path'
import { ExitCode } from '@stacksjs/types'
import { streetsSchema } from '../Data/bench/indexRam'
import { BENCH_API_KEY, BENCH_PORT, LocalTypesense } from '../Data/bench/localTypesense'
import { B4_MODES, formatB4Markdown, judgeB4, runRefreshCycles } from '../Data/bench/refresh'

interface Options {
  mode: string
  shards: string
  cycles: string
  settleSec: string
  docs?: string
  maxPeakGb: string
  out?: string
  json?: boolean
}

function syntheticDocs(count: number, shardIndex: number): string {
  const lines: string[] = []
  for (let i = 0; i < count; i++) {
    lines.push(JSON.stringify({
      id: `${shardIndex}_${i}`,
      name: `rue de la paix ${i}`,
      locality: ['paris'],
      country: 'FR',
      importance: 1000 + i,
    }))
  }
  return lines.join('\n')
}

async function measureRestartOnDir(dir: string, port: number, kind: 'clean' | 'crash'): Promise<B4RestartSample> {
  const started = performance.now()
  const proc = Bun.spawn([
    path.projectPath('pantry/.bin/typesense-server'),
    `--data-dir=${dir}`,
    `--api-key=${BENCH_API_KEY}`,
    `--api-port=${port}`,
    `--peering-port=${port + 1}`,
    '--enable-cors=false',
  ], { stdout: 'ignore', stderr: 'ignore' })

  try {
    for (let i = 0; i < 600; i++) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) {
          const durationMs = Math.round(performance.now() - started)
          return { kind, durationMs, readyAfterMinutes: Number((durationMs / 60_000).toFixed(4)) }
        }
      }
      catch {}
      await Bun.sleep(250)
    }
    throw new Error(`Typesense did not recover on ${kind} restart`)
  }
  finally {
    proc.kill(kind === 'crash' ? 'SIGKILL' : 'SIGTERM')
    await proc.exited
  }
}

export default defineCommand((cli) => {
  cli
    .command('bench:refresh', 'Run Benchmark B4 refresh cycles and restart timing against Typesense (#7)')
    .option('--mode <mode>', `Swap strategy: ${B4_MODES.join(', ')}`, { default: 'sharded' })
    .option('--shards <n>', 'Number of shards when --mode sharded (4 to 6)', { default: '4' })
    .option('--cycles <n>', 'Number of consecutive swap-and-drop cycles', { default: '10' })
    .option('--settle-sec <s>', 'Seconds to wait after dropping an old collection before reading settled RSS', { default: '5' })
    .option('--docs <file>', 'Optional JSONL street document file to import per cycle (uses synthetic sample if omitted)')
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
      mkdirSync(workDir, { recursive: true })
      const engine = new LocalTypesense(workDir, port)

      try {
        await engine.start()
        const docPayload = options.docs && existsSync(options.docs)
          ? readFileSync(options.docs, 'utf8').trim()
          : null

        const samples = await runRefreshCycles({
          mode,
          shards,
          cycles,
          driver: {
            readMemoryBytes: () => engine.activeBytes(),
            createAndImport: async (collection, shardIndex) => {
              const schema = streetsSchema(collection, 'no-geopoint')
              await engine.call('POST', '/collections', JSON.stringify(schema))
              const body = docPayload ?? syntheticDocs(500, shardIndex)
              await engine.call('POST', `/collections/${collection}/documents/import?action=create`, body)
            },
            swapAlias: async (alias, collection) => {
              await engine.call('PUT', `/aliases/${alias}`, JSON.stringify({ collection_name: collection }))
            },
            dropCollection: async (collection) => {
              await engine.call('DELETE', `/collections/${collection}`)
            },
            waitSettle: settleMs > 0 ? () => Bun.sleep(settleMs) : undefined,
          },
        })

        // Keep data dir on disk to measure clean and crash cold-start recovery.
        const restartDir = join(tmpdir(), `mapshq-b4-restart-${Date.now()}`)
        mkdirSync(restartDir, { recursive: true })
        const restarts: B4RestartSample[] = []
        try {
          await engine.stop()
          restarts.push(await measureRestartOnDir(restartDir, port, 'clean'))
          restarts.push(await measureRestartOnDir(restartDir, port, 'crash'))
        }
        finally {
          rmSync(restartDir, { recursive: true, force: true })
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
        rmSync(workDir, { recursive: true, force: true })
      }
    })
})
