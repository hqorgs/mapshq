// `buddy bench:checks --release <id>`: ask a release the questions of
// scripts/release-checks.ts, through the API on a Typesense of its own.
// For a trial build, which the gate refuses and nothing can publish.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { path } from '@stacksjs/path'
import { ExitCode } from '@stacksjs/types'
import { benchKey } from '../Data/bench/benchKey'
import { BENCH_PORT } from '../Data/bench/localTypesense'
import { LocalSwapStage } from '../Data/bench/swapStage'

export default defineCommand((cli) => {
  cli
    .command('bench:checks', 'Ask a release the search questions of the open issues, on this machine')
    .option('--release <id>', 'Release id, a directory under config.mapshq.artifacts.path')
    .option('--out <file>', 'Write every question and its answers to a JSON file')
    .action(async (options: { release?: string, out?: string }) => {
      const dir = join(tmpdir(), `mapshq-checks-${Date.now()}`)
      let stage: LocalSwapStage | null = null
      try {
        if (!options.release)
          throw new Error('--release is required')
        mkdirSync(dir, { recursive: true })
        const key = await benchKey('bench:checks')
        const keyFile = join(dir, 'key')
        writeFileSync(keyFile, key, { mode: 0o600 })
        stage = new LocalSwapStage({ dir, releases: resolve(config.mapshq.artifacts.path), port: BENCH_PORT + 20, key })
        await stage.open(options.release, 'load')
        log.info(`the API serves ${options.release}`)
        const child = Bun.spawn(['bun', 'scripts/release-checks.ts', ...(options.out ? ['--json', resolve(options.out)] : [])], {
          cwd: path.projectPath(),
          env: { ...process.env, BASE: stage.baseUrl, KEY_FILE: keyFile, PAUSE: '20' },
          stdout: 'inherit',
          stderr: 'inherit',
        })
        // A question answered otherwise is a finding, not a failure of the command.
        process.exitCode = await child.exited === 0 ? ExitCode.Success : ExitCode.FatalError
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
      finally {
        await stage?.close().catch(() => {})
        rmSync(dir, { recursive: true, force: true })
      }
    })
})
