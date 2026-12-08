import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { cutPmtilesExtract, REGION_EXTRACT_BBOXES } from '../Tiles/extracts'

export interface RefreshRegionExtractsPayload {
  sourceLocation?: string
  regions?: string[]
  maxZoom?: number
  planetDate?: string
}

/** Rebuild pre-built regional PMTiles extracts after a new weekly planet build (#171). */
export async function refreshRegionExtracts(payload: RefreshRegionExtractsPayload = {}): Promise<Array<{ region: string, tileCount: number, bytes: number, file: string }>> {
  const sourceLocation = payload.sourceLocation ?? config.mapshq.extracts.planetSource
  if (!sourceLocation)
    throw new Error('No planetSource configured for prebuilt extracts')
  const maxZoom = payload.maxZoom ?? 12
  const regions = (payload.regions ?? Object.keys(REGION_EXTRACT_BBOXES)).map(r => r.toUpperCase())
  const results: Array<{ region: string, tileCount: number, bytes: number, file: string }> = []

  for (const region of regions) {
    const bbox = REGION_EXTRACT_BBOXES[region]
    if (!bbox) continue
    const outFile = join(config.mapshq.extracts.dir, 'prebuilt', `${region}-z${maxZoom}.pmtiles`)
    const cut = await cutPmtilesExtract({
      sourceLocation,
      outFile,
      bbox,
      minZoom: 0,
      maxZoom,
      planetDate: payload.planetDate,
      name: `MapsHQ ${region} Basemap Extract`,
    })
    results.push({ region, tileCount: cut.tileCount, bytes: cut.bytes, file: cut.file })
    log.info(`[extracts/prebuilt] refreshed ${region} z0..${maxZoom}: ${cut.tileCount} tiles (${cut.bytes} bytes)`)
  }
  return results
}

export default new Job({
  name: 'RefreshRegionExtractsJob',
  description: 'Rebuild pre-built launch-country PMTiles extracts after a new planet build (#171)',
  queue: 'build',
  tries: 1,
  timeout: 3600,
  async handle(payload: RefreshRegionExtractsPayload = {}) {
    return await refreshRegionExtracts(payload)
  },
})
