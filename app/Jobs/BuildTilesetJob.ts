import type { GeoJsonGeometry } from '../Support/Geo/geojson'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Compression, TileType, writePMTiles } from 'ts-maps/server'
import DatasetFeature from '../Models/DatasetFeature'
import Tileset from '../Models/Tileset'
import { bboxesIntersect, encodeMvtTile, simplifyGeometryForZoom, tileBounds } from '../Support/Geo/geojson'
import { tilesInBbox } from '../Tiles/extracts'

export interface BuildTilesetPayload {
  tilesetId: number
}

/** Build a hosted PMTiles vector archive from a customer Dataset using ts-maps writer (#182). */
export async function buildTilesetById(payload: BuildTilesetPayload): Promise<{ publicId: string, version: number, tileCount: number, bytes: number, checksum: string }> {
  const tileset = await Tileset.where('id', payload.tilesetId).first()
  if (!tileset)
    throw new Error(`Tileset ${payload.tilesetId} not found`)

  await Tileset.where('id', tileset.id).update({ status: 'building' })
  try {
    const datasetId = Number((tileset as { dataset_id?: number }).dataset_id)
    const rows = await DatasetFeature.where('dataset_id', datasetId).get()
    if (rows.length === 0)
      throw new Error('Source dataset contains no features to tile')

    let minLng = 180
    let minLat = 90
    let maxLng = -180
    let maxLat = -90
    const parsedFeatures = rows.map((r, i) => {
      const fMinLng = Number(r.minLng)
      const fMinLat = Number(r.minLat)
      const fMaxLng = Number(r.maxLng)
      const fMaxLat = Number(r.maxLat)
      if (fMinLng < minLng) minLng = fMinLng
      if (fMinLat < minLat) minLat = fMinLat
      if (fMaxLng > maxLng) maxLng = fMaxLng
      if (fMaxLat > maxLat) maxLat = fMaxLat
      return {
        id: i + 1,
        featureId: String(r.featureId),
        geometry: JSON.parse(r.geometry) as GeoJsonGeometry,
        properties: { _id: String(r.featureId), ...(JSON.parse(r.properties || '{}') as Record<string, unknown>) },
        bbox: [fMinLng, fMinLat, fMaxLng, fMaxLat] as [number, number, number, number],
      }
    })

    const minZoom = Number(tileset.minZoom ?? 0)
    const maxZoom = Number(tileset.maxZoom ?? 8)
    const bbox: [number, number, number, number] = [minLng, minLat, maxLng, maxLat]
    const coords = tilesInBbox(bbox, minZoom, maxZoom)
    const layerName = tileset.publicId.replace(/[^a-z0-9_]/gi, '_')

    const tiles: Array<{ z: number, x: number, y: number, data: Uint8Array }> = []
    for (const c of coords) {
      const tBbox = tileBounds(c.z, c.x, c.y, 0.05)
      const tileFeatures = parsedFeatures
        .filter(f => bboxesIntersect(f.bbox, tBbox))
        .map(f => ({
          id: f.id,
          geometry: simplifyGeometryForZoom(f.geometry, c.z),
          properties: f.properties,
        }))
      if (tileFeatures.length === 0) continue
      const mvt = encodeMvtTile(layerName, tileFeatures, c.z, c.x, c.y)
      if (mvt.byteLength > 0)
        tiles.push({ z: c.z, x: c.x, y: c.y, data: mvt })
    }

    const nextVersion = Number(tileset.version ?? 1)
    const archiveBytes = await writePMTiles(tiles, {
      tileType: TileType.Mvt,
      tileCompression: Compression.None,
      bounds: bbox,
      center: [(minLng + maxLng) / 2, (minLat + maxLat) / 2, Math.floor((minZoom + maxZoom) / 2)],
      metadata: {
        name: tileset.name,
        version: String(nextVersion),
        vector_layers: [{ id: layerName, minzoom: minZoom, maxzoom: maxZoom, fields: {} }],
      },
    })

    const checksum = createHash('sha256').update(archiveBytes).digest('hex')
    const outFile = join(config.mapshq.tilesets.dir, String(tileset.teamId), `${tileset.publicId}-v${nextVersion}.pmtiles`)
    mkdirSync(dirname(outFile), { recursive: true })
    writeFileSync(outFile, archiveBytes)

    await Tileset.where('id', tileset.id).update({
      status: 'ready',
      tileCount: tiles.length,
      byteSize: archiveBytes.byteLength,
      checksum,
      storagePath: outFile,
      bounds: JSON.stringify(bbox),
      errorMessage: undefined,
    })

    log.info(`[tilesets] built ${tileset.publicId} v${nextVersion}: ${tiles.length} tiles, ${archiveBytes.byteLength} bytes`)
    return { publicId: tileset.publicId, version: nextVersion, tileCount: tiles.length, bytes: archiveBytes.byteLength, checksum }
  }
  catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await Tileset.where('id', tileset.id).update({ status: 'failed', errorMessage: message.slice(0, 500) })
    throw err
  }
}

export default new Job({
  name: 'BuildTilesetJob',
  description: 'Build a customer PMTiles vector archive from a Dataset (#182)',
  queue: 'build',
  tries: 1,
  timeout: 1800,
  async handle(payload: BuildTilesetPayload) {
    return await buildTilesetById(payload)
  },
})
