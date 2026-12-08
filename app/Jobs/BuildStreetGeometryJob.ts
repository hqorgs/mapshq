import type { LatLng } from '../Search/StreetIndex'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { createReadStream } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { populateStreetGeometry, storeFileName } from '../Search/tier2/build'

async function* readGeometryNdjson(filePath: string): AsyncGenerator<{ streetId: bigint, points: LatLng[] }> {
  const rl = createInterface({ input: createReadStream(filePath, 'utf8'), crlfDelay: Number.POSITIVE_INFINITY })
  for await (const raw of rl) {
    const line = raw.trim()
    if (!line) continue
    const row = JSON.parse(line) as { street_id: string | number, points: LatLng[] }
    if (!row.points || row.points.length < 2) continue
    yield { streetId: BigInt(row.street_id), points: row.points }
  }
}

/**
 * Emits the Tier 2 `geometry` table (simplified street centrelines for
 * house-number interpolation, #146) onto one built `addr-<shard>.sqlite`.
 */
export default new Job({
  name: 'BuildStreetGeometryJob',
  description: 'Build the Tier 2 street centreline geometry table for one shard',
  queue: 'builds',
  tries: 1,
  timeout: 2 * 60 * 60,

  async handle(payload: { input: string, outDir: string, shard: string }) {
    const started = performance.now()
    const filePath = join(payload.outDir, storeFileName(payload.shard))
    const result = await populateStreetGeometry(filePath, readGeometryNdjson(payload.input))
    const seconds = ((performance.now() - started) / 1000).toFixed(1)
    log.info(`[job] BuildStreetGeometryJob ${payload.shard}: ${result.geometries.toLocaleString()} street centrelines written in ${seconds} s`)
  },
})
