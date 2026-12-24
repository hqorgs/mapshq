#!/usr/bin/env bun
/**
 * Writes the example in the SDK's readme to `storage/framework/cache/examples`,
 * where `bun run typecheck:packages` compiles it against `@mapshq/sdk`. The
 * examples in `examples/` are projects of their own: `bun run build:examples`.
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const OUT = join(ROOT, 'storage/framework/cache/examples')
const README = 'packages/sdk/README.md'

const code = readFileSync(join(ROOT, README), 'utf8').match(/```ts\n(.*?)```/s)?.[1]
if (!code) throw new Error(`${README} has no example to check`)

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
writeFileSync(join(OUT, 'sdk-readme.ts'), `${code}\nexport {}\n`)
