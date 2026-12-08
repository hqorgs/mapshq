import type { OverturePlaceInput } from '../Search/Schemas/pois'
import type { StreetDocument } from '../Search/StreetIndex'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeZstdLines } from '../Data/Clustering'
import { duckdbRows } from '../Data/duckdb'
import { assertCountry, quoteSql } from '../Data/Staging'
import { OVERTURE_PLACES_SOURCE, poiImportance, toPoiDocument } from '../Search/Schemas/pois'

export interface IngestOverturePlacesPayload {
  /** Overture release tag (e.g. `2026-11-18.0`) or local Parquet glob path. */
  sourcePath: string
  /** ISO 3166-1 alpha-2 country code. */
  country: string
  /** Output `.jsonl.zst` file for Tier 1 POI documents. */
  outFile: string
  /** Importance cut-off (0..1000); defaults to `config.mapshq.poi.minImportance`. */
  minImportance?: number
}

/**
 * DuckDB SQL selecting launch-country Overture `places` rows with confidence,
 * category, brand and primary address fields (#145).
 */
export function overturePlacesSql(sourcePath: string, country: string): string {
  const cc = assertCountry(country)
  return `SELECT
  id,
  names.primary AS name,
  brand.names.primary AS brand,
  categories.primary AS category,
  categories.alternate AS alt_categories,
  confidence,
  (websites IS NOT NULL AND len(websites) > 0) OR (phones IS NOT NULL AND len(phones) > 0) AS has_contact,
  addresses[1].country AS country,
  addresses[1].freeform AS street,
  addresses[1].locality AS locality,
  addresses[1].region AS region,
  addresses[1].postcode AS postcode,
  ST_Y(geometry) AS lat,
  ST_X(geometry) AS lng
FROM read_parquet(${quoteSql(sourcePath)})
WHERE addresses[1].country = ${quoteSql(cc)}
  AND names.primary IS NOT NULL
  AND categories.primary IS NOT NULL
  AND confidence >= 0.5`
}

interface RawOverturePlaceRow {
  id: string
  name: string
  brand: string | null
  category: string
  alt_categories: string[] | null
  confidence: number
  has_contact: boolean
  country: string
  street: string | null
  locality: string | null
  region: string | null
  postcode: string | null
  lat: number
  lng: number
}

/** Filter and convert raw Overture places to Tier 1 POI documents respecting `minImportance`. */
export function filterOverturePlaces(
  rows: Iterable<OverturePlaceInput>,
  minImportance = config.mapshq.poi.minImportance,
): { documents: StreetDocument[], total: number, kept: number } {
  const documents: StreetDocument[] = []
  let total = 0
  for (const row of rows) {
    total++
    if (!row.name.trim() || !row.category.trim()) continue
    if (poiImportance(row) < minImportance) continue
    const doc = toPoiDocument(row)
    if (doc.name) documents.push(doc)
  }
  return { documents, total, kept: documents.length }
}

export default new Job({
  name: 'IngestOverturePlacesJob',
  description: 'Stage Overture places POIs for one launch country above the configured importance cut-off (#145)',
  queue: 'build',
  tries: 1,
  timeout: 1800,
  async handle(payload: IngestOverturePlacesPayload) {
    const cc = assertCountry(payload.country)
    const minImportance = payload.minImportance ?? config.mapshq.poi.minImportance
    mkdirSync(dirname(payload.outFile), { recursive: true })
    let total = 0
    let kept = 0

    async function* lines(): AsyncGenerator<string> {
      for await (const row of duckdbRows<RawOverturePlaceRow>(overturePlacesSql(payload.sourcePath, cc))) {
        total++
        const input: OverturePlaceInput = {
          id: row.id,
          name: row.name,
          brand: row.brand,
          category: row.category,
          categories: row.alt_categories ?? undefined,
          confidence: Number(row.confidence ?? 0),
          hasContact: Boolean(row.has_contact),
          country: row.country,
          street: row.street,
          locality: row.locality,
          region: row.region,
          postcode: row.postcode,
          lat: Number(row.lat),
          lng: Number(row.lng),
          source: OVERTURE_PLACES_SOURCE.slug,
        }
        if (poiImportance(input) < minImportance) continue
        const doc = toPoiDocument(input)
        if (!doc.name) continue
        kept++
        yield JSON.stringify(doc)
      }
    }

    const written = await writeZstdLines(lines(), payload.outFile)
    log.info(`[poi] ${cc}: kept ${kept}/${total} POIs (minImportance=${minImportance}, ${written.bytes} bytes)`)
    return { country: cc, total, kept, bytes: written.bytes, sha256: written.sha256, outFile: payload.outFile }
  },
})
