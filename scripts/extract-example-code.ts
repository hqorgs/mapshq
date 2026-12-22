#!/usr/bin/env bun
/**
 * Writes the scripts inside the Vue, Svelte, stx and Markdown examples to
 * `storage/framework/cache/examples`, where `bun run typecheck:packages`
 * compiles them against `@mapshq/sdk`.
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const OUT = join(ROOT, 'storage/framework/cache/examples')

const SOURCES: Record<string, { file: string, code: RegExp }> = {
  'vue.ts': { file: 'examples/vue/AddressAutocomplete.vue', code: /<script[^>]*>\n(.*?)<\/script>/s },
  'svelte.ts': { file: 'examples/svelte/AddressAutocomplete.svelte', code: /<script[^>]*>\n(.*?)<\/script>/s },
  'stx.ts': { file: 'examples/stx/address-form.stx', code: /<script[^>]*>\n(.*?)<\/script>/s },
  'sdk-readme.ts': { file: 'packages/sdk/README.md', code: /```ts\n(.*?)```/s },
}

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
for (const [name, { file, code }] of Object.entries(SOURCES)) {
  const found = readFileSync(join(ROOT, file), 'utf8').match(code)?.[1]
  if (!found) throw new Error(`${file} has no script to check`)
  // Svelte assigns a prop without a default before the script runs.
  const compiled = found.replace(/export let (\w+): string$/gm, 'let $1!: string')
  writeFileSync(join(OUT, name), `${compiled}\nexport {}\n`)
}
