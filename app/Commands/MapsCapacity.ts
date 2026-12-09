// `buddy maps:capacity`: report host memory, Typesense active RSS, artifact/Tier 2
// disk usage, and scaling-trigger headroom (#98).
import { writeFileSync } from 'node:fs'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import { collectCapacitySnapshot, formatCapacityMarkdown } from '../Support/capacity'

interface Options {
  typesenseUrl?: string
  typesenseKey?: string
  out?: string
  json?: boolean
}

export default defineCommand((cli) => {
  cli
    .command('maps:capacity', 'Inspect search/storage memory & disk capacity against scaling triggers (#98)')
    .option('--typesense-url <url>', 'Typesense base URL (defaults to config/search-engine.ts)')
    .option('--typesense-key <key>', 'Typesense API key (defaults to config/search-engine.ts)')
    .option('--out <file>', 'Write Markdown report to file')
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
