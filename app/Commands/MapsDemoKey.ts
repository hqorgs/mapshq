// `buddy maps:demo-key --project <uuid>`: the publishable key the home page's
// live demo (#115) calls `/v1/suggest` and `/v1/retrieve` with. It is limited
// to the `geocode` scope and to the origins in config/mapshq.ts `demo`, so it
// works only from mapshq.org; every visitor shares it, and the `v1` limiter
// gives each visitor `demo.perSecond` of it (config/security.ts). The key is
// printed once: set it as MAPS_DEMO_KEY, and the page shows the demo.
import process from 'node:process'
import { createApiKey } from '@stacksjs/auth'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import Project from '../Models/Project'
import { projectOwner } from '../Support/apiKeys'

interface Options { project?: string }

/** The demo key's restrictions: geocoding and tiles only, from the configured origins only. */
export function demoKeyOptions(projectId: number): Parameters<typeof createApiKey>[0] {
  const origins = config.mapshq.demo.origins
  if (!origins.length)
    throw new Error('config/mapshq.ts demo.origins is empty: a demo key must be limited to the site it runs on')
  return {
    owner: projectOwner(projectId),
    name: 'Home page demo',
    kind: 'publishable',
    scopes: ['geocode', 'tiles'],
    allowedOrigins: [...origins],
  }
}

export default defineCommand((cli) => {
  cli
    .command('maps:demo-key', 'Create the publishable key for the home page\'s live demo')
    .option('--project <uuid>', 'The project the key belongs to (MapsHQ\'s own)')
    .action(async (options: Options) => {
      try {
        if (!options.project)
          throw new Error('--project is required')
        const project = await Project.where('uuid', options.project).first()
        if (!project)
          throw new Error(`No project ${options.project}`)
        const { plaintext, key } = await createApiKey(demoKeyOptions(Number(project.id)))
        log.info(`Demo key ${key.hint} for ${String(project.name)}, limited to ${key.allowedOrigins.join(', ')}. Set it as MAPS_DEMO_KEY; shown once:`)
        console.log(plaintext)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
