// `buddy maps:internal-key --project <uuid> --name <name>`: a secret key for
// MapsHQ's own traffic - status probes, load tests (#75). It carries the
// `internal` scope, which customers cannot give a key, so nothing spent with
// it is metered or billed. The key is printed once.
import process from 'node:process'
import { createApiKey } from '@stacksjs/auth'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { INTERNAL_SCOPE } from '../Billing/meter'
import Project from '../Models/Project'
import { KEY_SCOPES, projectOwner } from '../Support/apiKeys'

interface Options { project?: string, name?: string }

export default defineCommand((cli) => {
  cli
    .command('maps:internal-key', 'Create a non-billable key for probes and load tests')
    .option('--project <uuid>', 'The project the key belongs to')
    .option('--name <name>', 'What the key is for, e.g. "statushq probe"')
    .action(async (options: Options) => {
      try {
        if (!options.project || !options.name?.trim())
          throw new Error('--project and --name are required')
        const project = await Project.where('uuid', options.project).first()
        if (!project)
          throw new Error(`No project ${options.project}`)
        const { plaintext, key } = await createApiKey({
          owner: projectOwner(Number(project.id)),
          name: options.name.trim(),
          kind: 'secret',
          scopes: [...KEY_SCOPES, INTERNAL_SCOPE],
        })
        log.info(`Internal key ${key.hint} for ${String(project.name)}. Shown once:`)
        console.log(plaintext)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
