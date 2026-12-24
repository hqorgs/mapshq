#!/usr/bin/env node
/** The `mapshq` command: runs `runCli` with the terminal's arguments. */

import process from 'node:process'
import { runCli } from './cli.ts'

process.exitCode = await runCli(process.argv.slice(2), {
  stdout: s => console.log(s),
  stderr: s => console.error(s),
})
