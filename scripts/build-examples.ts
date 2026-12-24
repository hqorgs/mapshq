#!/usr/bin/env bun
/**
 * Builds the examples as a customer would (#235): each is copied out of this
 * repository, installed with its framework's own packages and the packed
 * `@mapshq/sdk`, then type checked and built by its `build` script.
 *
 * `bun run build:examples` builds them all, `bun run build:examples vue` one.
 */

import { cpSync, existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

const ROOT = join(import.meta.dir, '..')
const EXAMPLES = join(ROOT, 'examples')
const all = readdirSync(EXAMPLES).filter(name => existsSync(join(EXAMPLES, name, 'package.json')))
const names = process.argv.length > 2 ? process.argv.slice(2) : all
const unknown = names.filter(name => !all.includes(name))
if (unknown.length > 0)
  throw new Error(`No such example: ${unknown.join(', ')}. There are ${all.join(', ')}.`)

const work = realpathSync(mkdtempSync(join(tmpdir(), 'mapshq-examples-')))

/** Not `process.env`: Bun put this app's `.env` in it, which is not for packages npm installs. */
const ENV = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].flatMap(name => process.env[name] ? [[name, process.env[name]]] : []).concat([['CI', '1']])) as Record<string, string>

function run(command: string[], cwd: string): boolean {
  return Bun.spawnSync(command, { cwd, env: ENV, stdout: 'inherit', stderr: 'inherit' }).exitCode === 0
}

const failed: string[] = []
try {
  if (!run(['bun', 'run', 'build:packages'], ROOT) || !run(['npm', 'pack', '--silent', '--pack-destination', work], join(ROOT, 'packages/sdk')))
    throw new Error('@mapshq/sdk does not build')
  const sdk = join(work, readdirSync(work).find(file => file.endsWith('.tgz'))!)

  for (const name of names) {
    console.log(`\n== ${name}`)
    const dir = join(work, name)
    cpSync(join(EXAMPLES, name), dir, { recursive: true, filter: source => !/[/\\](?:node_modules|dist|\.nuxt|\.output)$/.test(source) })
    if (!run(['npm', 'install', '--no-audit', '--no-fund', sdk], dir) || !run(['npm', 'run', 'build'], dir))
      failed.push(name)
    // One at a time on disk: some of these install hundreds of megabytes.
    rmSync(dir, { recursive: true, force: true })
  }
}
finally {
  rmSync(work, { recursive: true, force: true })
}

if (failed.length > 0) {
  console.error(`\nThese examples do not build: ${failed.join(', ')}`)
  process.exit(1)
}
console.log(`\nBuilt ${names.join(', ')}`)
