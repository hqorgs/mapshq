import type { GeoNamesDataset } from 'ts-maps/gazetteer'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { downloadGeoNames, parseGeoNamesAdmin1, parseGeoNamesCities } from 'ts-maps/gazetteer'
import { writeZstdLines } from '../Data/Clustering'
import { placeDocuments } from '../Data/Places'
import { INGESTED_STATUSES } from './StageSourceJob'
import DataSource from '../Models/DataSource'

export interface BuildPlacesPayload {
  /** Upper-case ISO codes. */
  countries: string[]
  /** Where `places.jsonl.zst` and `places.report.json` go. */
  outDir: string
  /** Where the GeoNames downloads are kept between builds. */
  cacheDir: string
  dataset?: GeoNamesDataset
}

export interface PlacesReport {
  dataset: GeoNamesDataset
  file: string
  places: number
  counts: Record<string, number>
  sha256: string
  builtAt: string
}

/** GeoNames tables, from the cache when this dataset was fetched before. */
async function geonames(cacheDir: string, dataset: GeoNamesDataset) {
  const file = join(cacheDir, `${dataset}.json`)
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as Awaited<ReturnType<typeof downloadGeoNames>>
  const sources = await downloadGeoNames({ dataset })
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(sources))
  return sources
}

export async function buildPlaces(payload: BuildPlacesPayload): Promise<PlacesReport> {
  const dataset = payload.dataset ?? 'cities500'
  const tables = await geonames(payload.cacheDir, dataset)
  const approved = new Set(DataSource.all()
    .filter(s => (INGESTED_STATUSES as readonly string[]).includes(s.status as string))
    .map(s => s.slug as string))
  const { documents, counts } = placeDocuments(
    parseGeoNamesCities(tables.cities),
    parseGeoNamesAdmin1(tables.admin1 ?? ''),
    payload.countries,
    country => (approved.has(`geonames-${country.toLowerCase()}`) ? `geonames-${country.toLowerCase()}` : undefined),
  )
  mkdirSync(payload.outDir, { recursive: true })
  const file = join(payload.outDir, 'places.jsonl.zst')
  const { sha256 } = await writeZstdLines((async function* () { for (const d of documents) yield JSON.stringify(d) })(), file)
  const report: PlacesReport = { dataset, file, places: documents.length, counts, sha256, builtAt: new Date().toISOString() }
  writeFileSync(join(payload.outDir, 'places.report.json'), `${JSON.stringify(report, null, 2)}\n`)
  return report
}

/**
 * Builds the Tier 1 place documents (#29) from GeoNames for the launch
 * countries whose GeoNames source is approved, and records the count per
 * country for the memory budget.
 */
export default new Job({
  name: 'BuildPlacesJob',
  description: 'Build the Tier 1 place documents from GeoNames',
  queue: 'builds',
  tries: 1,
  timeout: 60 * 60,

  async handle(payload: BuildPlacesPayload) {
    const report = await buildPlaces(payload)
    log.info(`[job] BuildPlacesJob wrote ${report.file}: ${report.places.toLocaleString()} places (${Object.entries(report.counts).map(([c, n]) => `${c} ${n}`).join(', ')})`)
  },
})
