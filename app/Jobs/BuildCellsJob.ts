import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { join } from 'node:path'
import { populateCells, storeFileName } from '../Search/tier2/build'

/**
 * Builds or rebuilds the zoom-16 quadkey `cell` table on one Tier 2 shard
 * (`addr-<shard>.sqlite`) for address-level reverse geocoding (#140).
 */
export default new Job({
  name: 'BuildCellsJob',
  description: 'Build the zoom-16 quadkey cell index for one Tier 2 shard',
  queue: 'builds',
  tries: 1,
  timeout: 2 * 60 * 60,

  async handle(payload: { outDir: string, shard: string }) {
    const started = performance.now()
    const filePath = join(payload.outDir, storeFileName(payload.shard))
    const { cells, points, bytes } = await populateCells(filePath)
    const seconds = ((performance.now() - started) / 1000).toFixed(1)
    log.info(`[job] BuildCellsJob ${payload.shard}: ${cells.toLocaleString()} cells, ${points.toLocaleString()} points, ${(bytes / (1024 * 1024)).toFixed(1)} MB total, ${seconds} s`)
  },
})
