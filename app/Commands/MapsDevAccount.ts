// `buddy maps:dev-account`: the local development account (#15). Creates
// dev@mapshq.test with its team and project on first run, and prints a secret
// and a publishable key for it; rerunning revokes the previous development
// keys and prints new ones. Refused unless APP_ENV names a developer's machine.
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { DEV_ACCOUNT_EMAIL, ensureDevAccount } from '../Support/devAccount'

interface Options { email?: string }

export default defineCommand((cli) => {
  cli
    .command('maps:dev-account', 'Create the local development account and print keys for it')
    .option('--email <email>', 'The account\'s email', { default: DEV_ACCOUNT_EMAIL })
    .action(async (options: Options) => {
      try {
        const account = await ensureDevAccount(options.email ?? DEV_ACCOUNT_EMAIL)
        if (account.password)
          log.info(`Created ${account.email}. Its password, shown once (sign in at /login):\n  ${account.password}`)
        else
          log.info(`${account.email} already exists; use /forgot-password if its password is lost.`)
        if (account.revokedKeys)
          log.info(`Revoked ${account.revokedKeys} earlier development key(s).`)
        log.info(`Project ${account.projectUuid}. Keys, shown once:`)
        console.log(`MAPSHQ_SECRET_KEY=${account.secretKey}`)
        console.log(`MAPSHQ_PUBLISHABLE_KEY=${account.publishableKey}`)
        log.info(`The publishable key works from ${account.publishableOrigins.join(', ')}.`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
