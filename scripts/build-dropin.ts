#!/usr/bin/env bun
/**
 * Build the hosted drop-in MapsHQ autocomplete bundle (`public/assets/autocomplete@1.js`) (#131).
 */

import { copyFileSync, mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const outDir = join(ROOT, 'public/assets')
mkdirSync(outDir, { recursive: true })

const built = await Bun.build({
  entrypoints: [join(ROOT, 'packages/dropin/src/index.ts')],
  outdir: outDir,
  naming: 'autocomplete@1.js',
  target: 'browser',
  // Pages load it with a plain `<script>`, where an `export` is a syntax error.
  format: 'iife',
  minify: true,
  banner: '/* eslint-disable */',
})

if (!built.success) {
  for (const log of built.logs) console.error(log)
  process.exit(1)
}

const versioned = join(outDir, 'autocomplete@1.js')
const latest = join(outDir, 'autocomplete.js')
copyFileSync(versioned, latest)
const bytes = statSync(versioned).size
const gzBytes = Bun.gzipSync(await Bun.file(versioned).bytes()).byteLength
console.log(`Built ${versioned}: ${bytes} bytes raw (${gzBytes} bytes gzip)`)
