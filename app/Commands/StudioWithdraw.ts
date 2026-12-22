// `buddy studio:withdraw <version>`: take a bad MapsHQ Studio release
// out of the update feed (#139). Naming the version keeps a release that went
// out in the meantime from being withdrawn by mistake. Then fix the problem
// and release a higher version: a feed never goes back to an older one, and
// an app that already updated needs the new one.
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { readStudioRelease, studioUpdates, withdrawStudioRelease } from '../Support/studioRelease'

interface Options { channel?: string }

export default defineCommand((cli) => {
  cli
    .command('studio:withdraw <version>', 'Take the current MapsHQ Studio release out of the update feed')
    .option('--channel <channel>', 'Its release channel (default: stable)')
    .action(async (version: string, options: Options) => {
      try {
        const updates = studioUpdates()
        if (!updates)
          throw new Error('config/desktop.ts has no macos.updates, so there is no feed')
        const channel = { ...updates, ...(options.channel ? { channel: options.channel } : {}) }
        const live = await readStudioRelease(channel)
        if (!live)
          throw new Error('The feed offers no release')
        if (version !== live.version)
          throw new Error(`The feed offers ${live.version}, not ${version}, so nothing was withdrawn`)
        const removed = await withdrawStudioRelease(channel)
        log.success(`Withdrew MapsHQ Studio ${live.version}: removed ${removed.join(', ')}`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
