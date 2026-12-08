import { randomBytes } from 'node:crypto'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import Dataset from '../Models/Dataset'
import DatasetFeature from '../Models/DatasetFeature'
import { validateGeoJsonGeometry } from '../Support/Geo/geojson'

export interface ImportDatasetPayload {
  datasetId: number
  teamId: number
  /** GeoJSON FeatureCollection JSON or newline-delimited GeoJSON Features (NDJSON). */
  rawContent: string
  maxFeatures: number
  maxBytes: number
}

export interface ImportDatasetResult {
  imported: number
  skipped: number
  totalBytes: number
  errors: Array<{ index: number, message: string }>
}

/** Parse and bulk-insert GeoJSON / NDJSON features into a Dataset with progress tracking (#181). */
export async function runDatasetImport(
  payload: ImportDatasetPayload,
  onProgress?: (processed: number, total: number) => void,
): Promise<ImportDatasetResult> {
  const dataset = await Dataset.where('id', payload.datasetId).first()
  if (!dataset || Number(dataset.teamId) !== payload.teamId)
    throw new Error(`Dataset ${payload.datasetId} not found`)

  const trimmed = payload.rawContent.trim()
  let rawFeatures: unknown[] = []
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { type?: string, features?: unknown[] }
      if (parsed.type === 'FeatureCollection' && Array.isArray(parsed.features))
        rawFeatures = parsed.features
      else if (parsed.type === 'Feature')
        rawFeatures = [parsed]
      else
        throw new Error('Expected GeoJSON FeatureCollection, Feature, or NDJSON lines')
    }
    catch {
      // Fall back to NDJSON parsing
      rawFeatures = trimmed.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
    }
  }
  else {
    rawFeatures = trimmed.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
  }

  const currentCount = Number(dataset.featureCount ?? 0)
  const currentBytes = Number(dataset.byteSize ?? 0)
  let imported = 0
  let skipped = 0
  let addedBytes = 0
  const errors: Array<{ index: number, message: string }> = []
  const maxFeatBytes = Number(config.mapshq.datasets.maxFeatureBytes || 262_144)
  const maxVertices = Number(config.mapshq.datasets.maxFeatureVertices || 10_000)

  for (let i = 0; i < rawFeatures.length; i++) {
    try {
      if (currentCount + imported >= payload.maxFeatures)
        throw new Error(`Dataset feature limit of ${payload.maxFeatures} reached`)

      const f = rawFeatures[i] as { id?: unknown, type?: string, geometry?: unknown, properties?: unknown }
      if (!f || typeof f !== 'object' || f.type !== 'Feature')
        throw new Error('Item must be a GeoJSON Feature')

      const validated = validateGeoJsonGeometry(f.geometry, maxVertices, `features[${i}].geometry`)
      const props = f.properties && typeof f.properties === 'object' && !Array.isArray(f.properties)
        ? f.properties as Record<string, unknown>
        : {}
      const geomJson = JSON.stringify(validated.geometry)
      const propsJson = JSON.stringify(props)
      const bytes = Buffer.byteLength(geomJson, 'utf8') + Buffer.byteLength(propsJson, 'utf8')
      if (bytes > maxFeatBytes)
        throw new Error(`Feature exceeds maximum size of ${maxFeatBytes} bytes`)
      if (currentBytes + addedBytes + bytes > payload.maxBytes)
        throw new Error(`Team dataset byte quota of ${payload.maxBytes} bytes exceeded`)

      const featureId = f.id !== undefined && f.id !== null && String(f.id).trim()
        ? String(f.id).trim().slice(0, 120)
        : `feat_${randomBytes(8).toString('hex')}`

      const existing = await DatasetFeature.where('dataset_id', dataset.id).where('feature_id', featureId).first()
      if (existing) {
        await DatasetFeature.where('id', existing.id).update({
          geometryType: validated.geometry.type,
          geometry: geomJson,
          properties: propsJson,
          minLng: validated.bbox[0],
          minLat: validated.bbox[1],
          maxLng: validated.bbox[2],
          maxLat: validated.bbox[3],
          byteSize: bytes,
        })
        addedBytes += bytes - Number(existing.byteSize ?? 0)
      }
      else {
        await DatasetFeature.create({
          dataset_id: dataset.id,
          teamId: payload.teamId,
          featureId,
          geometryType: validated.geometry.type,
          geometry: geomJson,
          properties: propsJson,
          minLng: validated.bbox[0],
          minLat: validated.bbox[1],
          maxLng: validated.bbox[2],
          maxLat: validated.bbox[3],
          byteSize: bytes,
        })
        imported++
        addedBytes += bytes
      }
    }
    catch (err) {
      skipped++
      errors.push({ index: i, message: err instanceof Error ? err.message : String(err) })
    }

    if (onProgress && ((i + 1) % 100 === 0 || i + 1 === rawFeatures.length))
      onProgress(i + 1, rawFeatures.length)
  }

  await Dataset.where('id', dataset.id).update({
    featureCount: currentCount + imported,
    byteSize: Math.max(0, currentBytes + addedBytes),
  })
  log.info(`[datasets] imported ${imported} features (${skipped} skipped) into dataset ${dataset.publicId}`)
  return { imported, skipped, totalBytes: Math.max(0, currentBytes + addedBytes), errors }
}

export default new Job({
  name: 'ImportDatasetJob',
  description: 'Bulk import GeoJSON or NDJSON features into a customer dataset (#181)',
  queue: 'default',
  tries: 1,
  timeout: 600,
  async handle(payload: ImportDatasetPayload) {
    return await runDatasetImport(payload)
  },
})
