// `buddy maps:capacity`: what this box uses (memory by component, page cache,
// volumes, releases on disk, suggest latency) against the scaling triggers of
// docs/operations/capacity-and-cost.md (#98). Exits non-zero when one is reached.
import { writeFileSync } from 'node:fs'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import { windowStart } from '../Billing/request-stats'
import { sloSettings, suggestLatency } from '../Slo/slo'
import { collectCapacitySnapshot, formatCapacityMarkdown } from '../Support/capacity'

interface Options {
  typesenseUrl?: string
  typesenseKey?: string
  out?: string
  hours: string
  json?: boolean
}

export default defineCommand((cli) => {
  cli
    .command('maps:capacity', 'Report memory, disk and latency on this box against the scaling triggers')
    .option('--typesense-url <url>', 'Typesense base URL (defaults to config/search-engine.ts)')
    .option('--typesense-key <key>', 'Typesense API key (defaults to config/search-engine.ts)')
    .option('--out <file>', 'Write Markdown report to file')
    .option('--hours <n>', 'How far back to read suggest latency', { default: '24' })
    .option('--json', 'Print snapshot as JSON')
    .action(async (options: Options) => {
      try {
        const ts = config.searchEngine?.typesense
        const defaultUrl = ts?.host ? `${ts.protocol || 'http'}://${ts.host}:${ts.port || 8108}` : undefined
        const snapshot = await collectCapacitySnapshot({
          artifactsPath: config.mapshq.artifacts.path,
          storePath: config.mapshq.store.path,
          typesenseUrl: options.typesenseUrl || defaultUrl,
          typesenseApiKey: options.typesenseKey || ts?.apiKey || undefined,
          suggest: async () => {
            const to = new Date()
            const from = new Date(to.getTime() - Number(options.hours) * 3_600_000)
            const latency = await suggestLatency(windowStart(from), windowStart(to))
            return { ...latency, budgetMs: sloSettings().suggestP95Ms }
          },
        })

        const markdown = formatCapacityMarkdown(snapshot)
        if (options.out)
          writeFileSync(options.out, `${markdown}\n`)

        if (options.json)
          console.log(JSON.stringify(snapshot, null, 2))
        else
          log.info(markdown)

        const hasAction = snapshot.triggers.some(t => t.level === 'action')
        process.exitCode = hasAction ? ExitCode.FatalError : ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
