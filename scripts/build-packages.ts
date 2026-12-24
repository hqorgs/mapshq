#!/usr/bin/env bun
/**
 * Builds the npm packages in `packages/` to `dist`: JavaScript that Node runs,
 * and type declarations. `bun run build:packages`.
 */

import { chmod, rm } from 'node:fs/promises'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')

/** The SDK first: the CLI and the MCP server compile against its declarations. */
for (const name of ['sdk', 'cli', 'mcp']) {
  const dir = join(ROOT, 'packages', name)
  await rm(join(dir, 'dist'), { recursive: true, force: true })
  const tsc = Bun.spawnSync(['bun', 'x', '--bun', 'tsc', '-p', join(dir, 'tsconfig.build.json'), '--pretty', 'false'], { cwd: ROOT, stdout: 'inherit', stderr: 'inherit' })
  if (tsc.exitCode !== 0)
    throw new Error(`packages/${name} does not compile`)
  const { bin = {} } = await Bun.file(join(dir, 'package.json')).json() as { bin?: Record<string, string> }
  for (const file of Object.values(bin))
    await chmod(join(dir, file), 0o755)
}
