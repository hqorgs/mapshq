// `buddy docs:llms`: generate `llms.txt`, `llms-full.txt`, and plain-markdown
// mirrors of every public docs page listed in `config/docs.ts` (#118).
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { generateDocsLlm } from '../Support/docsLlm'

interface Options {
  out?: string
  baseUrl?: string
}

export default defineCommand((cli) => {
  cli
    .command('docs:llms', 'Generate llms.txt, llms-full.txt, and per-page plain Markdown for AI assistants (#118)')
    .option('--out <dir>', 'Output directory (default: dist/docs)')
    .option('--base-url <url>', 'Public docs base URL (default: https://docs.mapshq.org)')
    .action((options: Options) => {
      try {
        const result = generateDocsLlm({
          ...(options.out ? { outDir: options.out } : {}),
          ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
        })
        log.info(`Generated llms.txt, llms-full.txt, and ${result.pages.length} plain-markdown doc pages in ${result.llmsTxtPath}`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
