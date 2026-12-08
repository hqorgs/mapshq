import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import { join } from 'node:path'
import { buildSpriteBundle } from '../Tiles/sprites'

export default defineCommand((cli) => {
  cli
    .command('maps:sprites:build', 'Pack SVG map icons into 1x and 2x PNG/JSON sprite sheets (#164)')
    .option('--icons <dir>', 'Source SVG icon directory', { default: join(process.cwd(), 'resources/map-icons') })
    .option('--out <dir>', 'Output sprites root directory', { default: config.mapshq.styles.spritesDir })
    .option('--version <ver>', 'Version directory name', { default: config.mapshq.styles.spriteVersion })
    .action(async (options: { icons?: string, out?: string, version?: string }) => {
      try {
        const res = buildSpriteBundle(
          options.icons || join(process.cwd(), 'resources/map-icons'),
          options.out || config.mapshq.styles.spritesDir,
          options.version || config.mapshq.styles.spriteVersion,
        )
        log.success(`Packed ${res.iconCount} sprite icons (1x + 2x + SDF) into ${res.dir}`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error('maps:sprites:build failed', error)
        process.exitCode = ExitCode.FatalError
      }
    })
})
