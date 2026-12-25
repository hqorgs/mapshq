// `buddy bench:swap --from <release> --to <release>`: refresh under load (#41).
// Serves one release through the API, then publishes the other over it, rolls
// back and kills the engine, all while requests keep arriving. Every request
// has to be answered, except while the engine is dead.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { createApiKey } from '@stacksjs/auth'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import { INTERNAL_SCOPE } from '../Billing/meter'
import { BENCH_PORT } from '../Data/bench/localTypesense'
import { recordServedBefore } from '../Data/bench/servedBefore'
import { formatSwapMarkdown, judgeSwap, runSwap } from '../Data/bench/swap'
import { LocalSwapStage } from '../Data/bench/swapStage'
import Project from '../Models/Project'
import { prefixStreams } from '../Search/loadtest'
import { KEY_SCOPES, projectOwner } from '../Support/apiKeys'
import { ensureDevAccount } from '../Support/devAccount'
import { loadAddresses } from './MapsLoadtest'

interface Options { from?: string, to?: string, rps: string, steady: string, instance: string, out?: string, kill?: boolean }

/** A key with no rate limit and no bill, on the development account: refused outside a local environment. */
async function loadKey(): Promise<string> {
  const { projectUuid } = await ensureDevAccount()
  const project = await Project.where('uuid', projectUuid).first()
  const { plaintext } = await createApiKey({ owner: projectOwner(Number(project!.id)), name: 'bench:swap', kind: 'secret', scopes: [...KEY_SCOPES, INTERNAL_SCOPE] })
  return plaintext
}

function positive(value: string, name: string): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0)
    throw new Error(`invalid --${name} ${value}`)
  return n
}

export default defineCommand((cli) => {
  cli
    .command('bench:swap', 'Replace the live release and put it back while requests keep arriving (#41)')
    .option('--from <release>', 'The release to serve first')
    .option('--to <release>', 'The release to publish over it')
    .option('--rps <n>', 'Requests per second throughout', { default: '20' })
    .option('--steady <s>', 'Seconds of plain load before and after each change', { default: '60' })
    .option('--instance <type>', 'Instance type, for the report', { default: 'local' })
    .option('--no-kill', 'Leave out the killed engine')
    .option('--out <file>', 'Write the Markdown report to a file')
    .action(async (options: Options) => {
      const dir = join(tmpdir(), `mapshq-swap-${Date.now()}`)
      let stage: LocalSwapStage | null = null
      try {
        if (!options.from || !options.to || options.from === options.to)
          throw new Error('--from and --to name two different releases')
        const rps = positive(options.rps, 'rps')
        const steadySec = positive(options.steady, 'steady')
        mkdirSync(dir, { recursive: true })
        // Both are published releases, which this machine cannot know (#41). `loadKey` has refused any database but a local one.
        const key = await loadKey()
        for (const release of [options.from, options.to])
          await recordServedBefore(release)
        stage = new LocalSwapStage({ dir, releases: config.mapshq.artifacts.path, port: BENCH_PORT + 10, key })
        await stage.open(options.from)
        log.info(`the API serves ${options.from}`)
        const queries = prefixStreams(await loadAddresses({}))
        const run = await runSwap({
          from: options.from,
          to: options.to,
          rps,
          steadySec,
          queries,
          stage: options.kill === false ? { send: stage.send, publish: stage.publish, rollback: stage.rollback } : stage,
          onStep: step => log.info(`${step.phase}: ${((step.endedAt - step.startedAt) / 1000).toFixed(1)} s`),
        })
        const verdict = judgeSwap(run)
        const markdown = formatSwapMarkdown(run, verdict, [`Machine: ${options.instance}, ${availableParallelism()} CPUs, ${(totalmem() / 2 ** 30).toFixed(0)} GiB of memory, running the engine, the API, the publish and the load`])
        if (options.out)
          writeFileSync(options.out, `# Refresh under load\n\n${markdown}\n`)
        log.info(markdown)
        process.exitCode = verdict.passed ? ExitCode.Success : ExitCode.FatalError
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
      finally {
        await stage?.close().catch(() => {})
        rmSync(dir, { recursive: true, force: true })
      }
    })
})
