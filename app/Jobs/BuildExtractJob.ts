import type { Bbox } from '../Tiles/extracts'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import Extract from '../Models/Extract'
import { cutPmtilesExtract } from '../Tiles/extracts'

export interface BuildExtractPayload {
  extractId: number
  sourceLocation?: string
  planetDate?: string
}

/** Cut one queued regional PMTiles extract and mark it ready (#171). */
export async function buildExtractById(payload: BuildExtractPayload): Promise<{ publicId: string, tileCount: number, bytes: number }> {
  const row = await Extract.where('id', payload.extractId).first()
  if (!row)
    throw new Error(`Extract ${payload.extractId} not found`)

  const sourceLocation = payload.sourceLocation ?? config.mapshq.extracts.planetSource
  if (!sourceLocation)
    throw new Error('No planetSource configured for PMTiles extracts')

  await Extract.where('id', row.id).update({ status: 'running' })
  try {
    const bbox = JSON.parse(row.bbox) as Bbox
    const outFile = join(config.mapshq.extracts.dir, `${row.publicId}.pmtiles`)
    const cut = await cutPmtilesExtract({
      sourceLocation,
      outFile,
      bbox,
      minZoom: Number(row.minZoom),
      maxZoom: Number(row.maxZoom),
      planetDate: payload.planetDate,
      name: row.region ? `MapsHQ ${row.region} Extract` : `MapsHQ Custom Extract ${row.publicId}`,
    })
    const expiresAt = new Date(Date.now() + config.mapshq.extracts.retentionDays * 86_400_000).toISOString()
    await Extract.where('id', row.id).update({
      status: 'ready',
      actualBytes: cut.bytes,
      tileCount: cut.tileCount,
      storagePath: cut.file,
      planetDate: cut.planetDate,
      expiresAt,
      errorMessage: undefined,
    })
    log.info(`[extracts] built ${row.publicId}: ${cut.tileCount} tiles, ${cut.bytes} bytes`)
    return { publicId: row.publicId, tileCount: cut.tileCount, bytes: cut.bytes }
  }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await Extract.where('id', row.id).update({ status: 'failed', errorMessage: message.slice(0, 500) })
    throw error
  }
}

export default new Job({
  name: 'BuildExtractJob',
  description: 'Cut a regional PMTiles extract from the read-only planet archive (#171)',
  queue: 'build',
  tries: 1,
  timeout: 1800,
  async handle(payload: BuildExtractPayload) {
    return await buildExtractById(payload)
  },
})
