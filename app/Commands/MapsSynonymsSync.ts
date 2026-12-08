import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { syncSynonyms } from '../Search/Synonyms'

interface Options {
  collection?: string
  dryRun?: boolean
}

export default defineCommand((cli) => {
  cli
    .command('maps:synonyms:sync', 'Apply versioned search synonym sets to the active Typesense collection (#148)')
    .option('--collection <name>', 'Target collection name (defaults to the active release pointer)')
    .option('--dry-run', 'List synonym sets and rule counts without writing to Typesense', { default: false })
    .action(async (options: Options) => {
      try {
        const result = await syncSynonyms({
          collection: options.collection,
          dryRun: Boolean(options.dryRun),
        })
        for (const s of result.sets)
          log.info(`  ${s.language} (v${s.version}): ${s.count} synonym rules`)
        if (result.dryRun) {
          log.info(`[dry-run] ${result.totalRules} rules ready for collection "${result.collection}"`)
        }
        else {
          log.success(`Applied ${result.totalRules} synonym rules to "${result.collection}"`)
        }
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error('maps:synonyms:sync failed', error)
        process.exitCode = ExitCode.FatalError
      }
    })
})
