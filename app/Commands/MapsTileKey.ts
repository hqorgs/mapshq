// `buddy maps:tile-key --project <uuid>`: the publishable key MapsHQ's own
// servers read planet tiles with, for tilequery (#168) and static maps (#165).
// It carries only the `tiles` scope. The caller of either endpoint pays for
// the request; the tiles behind it are counted against this key. The key is
// printed once: set it as MAPS_TILEQUERY_KEY. The tiles Worker knows it about
// two minutes later.
import process from 'node:process'
import { createApiKey } from '@stacksjs/auth'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import Project from '../Models/Project'
import { projectOwner } from '../Support/apiKeys'

interface Options { project?: string }

/**
 * Tiles only. A publishable key names the origins a browser may use it from;
 * the server sends none, which the tiles Worker allows.
 */
export function tileKeyOptions(projectId: number): Parameters<typeof createApiKey>[0] {
  return {
    owner: projectOwner(projectId),
    name: 'Tilequery and static maps',
    kind: 'publishable',
    scopes: ['tiles'],
    allowedOrigins: [...config.mapshq.demo.origins],
  }
}

export default defineCommand((cli) => {
  cli
    .command('maps:tile-key', 'Create the key tilequery and static maps read tiles with')
    .option('--project <uuid>', 'The project the key belongs to (MapsHQ\'s own)')
    .action(async (options: Options) => {
      try {
        if (!options.project)
          throw new Error('--project is required')
        const project = await Project.where('uuid', options.project).first()
        if (!project)
          throw new Error(`No project ${options.project}`)
        const { plaintext, key } = await createApiKey(tileKeyOptions(Number(project.id)))
        log.info(`Tile key ${key.hint} for ${String(project.name)}. Set it as MAPS_TILEQUERY_KEY; shown once:`)
        console.log(plaintext)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
