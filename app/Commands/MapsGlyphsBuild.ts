import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import { buildGlyphBundle, DEFAULT_FONT_STACKS, LAUNCH_GLYPH_RANGES } from '../Tiles/glyphs'

export default defineCommand((cli) => {
  cli
    .command('maps:glyphs:build', 'Generate SDF glyph PBF ranges for MapsHQ font stacks (#163)')
    .option('--out <dir>', 'Output directory', { default: config.mapshq.styles.glyphsDir })
    .action(async (options: { out?: string }) => {
      try {
        const outDir = options.out || config.mapshq.styles.glyphsDir
        const built = buildGlyphBundle(outDir, DEFAULT_FONT_STACKS, LAUNCH_GLYPH_RANGES)
        log.success(`Built ${built.files} glyph PBF files (${(built.bytes / 1024).toFixed(1)} KiB) for ${built.fontStacks.length} font stacks in ${outDir}`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error('maps:glyphs:build failed', error)
        process.exitCode = ExitCode.FatalError
      }
    })
})
