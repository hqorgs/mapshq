import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { buildAndPersistBuiltinStyles } from '../Tiles/styles'

export default defineCommand((cli) => {
  cli
    .command('maps:styles:build', 'Generate hosted MapsHQ styles from ts-maps and persist versioned documents (#162)')
    .action(async () => {
      try {
        const built = await buildAndPersistBuiltinStyles()
        for (const s of built)
          log.info(`  ${s.id}@v${s.version} (${s.contentHash.slice(0, 12)}) ${s.changed ? 'written' : 'unchanged'} -> ${s.storagePath}`)
        log.success(`Built ${built.length} hosted style(s)`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error('maps:styles:build failed', error)
        process.exitCode = ExitCode.FatalError
      }
    })
})
