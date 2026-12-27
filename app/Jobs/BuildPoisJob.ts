import type { BBox } from '../Data/CountryBounds'
import type { PoiRow } from '../Data/Pois'
import type { StreetImportDocument } from '../Data/StreetDocument'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { writeZstdLines } from '../Data/Clustering'
import { duckdbRows } from '../Data/duckdb'
import { misplacedPoisSql, overturePlacesPath, placeCountry, poiRowsSql, poiSourceSlug, toPoiDocument } from '../Data/Pois'
import { INGESTED_STATUSES } from './StageSourceJob'
import DataSource from '../Models/DataSource'

/**
 * Points of interest (#145): Overture places of the launch countries as
 * `pois.jsonl.zst`, the most important `maxDocuments` of them.
 *
 * Two passes, neither holding the release in memory. The first streams the
 * places theme from the bucket (app/Data/Pois.ts), turns every kept place
 * into a document, writes it to one of `BUCKETS` candidate files by id and
 * counts documents per importance. The cut-off is then the lowest importance
 * at which no more than `maxDocuments` remain; ties at the boundary are all
 * left out, so the result never depends on the order DuckDB returned rows in.
 * The second pass reads the buckets in order, keeps documents at or above the
 * cut-off and writes each bucket sorted by id: the same release and settings
 * always give the same file.
 */

export interface BuildPoisPayload {
  /** Upper-case ISO codes. */
  countries: string[]
  /** The Overture release to read (`2026-11-18.0`). */
  overtureRelease: string
  /** The places Parquet to read instead of the release's theme in the bucket (tests, a local extract). */
  input?: string
  /** Read only these boxes instead of the countries' own (`buddy maps:sample`'s area). */
  bounds?: readonly BBox[]
  /** Where `pois.jsonl.zst` and `pois.report.json` go. */
  outDir: string
  minConfidence: number
  maxDocuments: number
}

export interface PoisReport {
  overtureRelease: string
  file: string
  /** Documents written. */
  pois: number
  /** Places that passed the filters, before the cut-off. */
  candidates: number
  /** Lowest importance kept; 0 when every candidate fit. */
  minImportance: number
  minConfidence: number
  maxDocuments: number
  /** Documents written per country. */
  counts: Record<string, number>
  /** Documents written per category, most first. */
  categories: Record<string, number>
  /** Places read that no approved country source covers, or whose name folded to nothing. */
  skipped: number
  /** Places left out per country because their point is not their own (`misplacedPoisSql`, #392). */
  misplaced: Record<string, number>
  sha256: string
  builtAt: string
}

/** Candidate files the first pass spreads documents over; each is sorted in memory by the second. */
export const BUCKETS = 64

const bucketOf = (id: string): number => Number(BigInt(id) % BigInt(BUCKETS))

/** The lowest importance at which at most `max` documents remain (0 when all fit). */
export function importanceCutoff(histogram: ReadonlyMap<number, number>, max: number): number {
  const total = [...histogram.values()].reduce((s, n) => s + n, 0)
  if (total <= max)
    return 0
  let kept = 0
  let cutoff = Number.POSITIVE_INFINITY
  for (const importance of [...histogram.keys()].sort((a, b) => b - a)) {
    const n = histogram.get(importance)!
    if (kept + n > max)
      break
    kept += n
    cutoff = importance
  }
  return cutoff
}

export async function buildPois(payload: BuildPoisPayload): Promise<PoisReport> {
  const approved = new Set(DataSource.all()
    .filter(s => (INGESTED_STATUSES as readonly string[]).includes(s.status as string))
    .map(s => s.slug as string))
  const wanted = new Set(payload.countries.map(c => c.toUpperCase()).filter(c => approved.has(poiSourceSlug(c))))
  if (!wanted.size)
    throw new Error(`no approved places source for ${payload.countries.join(',')} in DataSource; run the DataSource seeder first`)

  mkdirSync(payload.outDir, { recursive: true })
  const work = join(payload.outDir, 'candidates')
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  try {
    // Pass 1: filter, build, bucket, count.
    const buckets: string[][] = Array.from({ length: BUCKETS }, () => [])
    const bucketFiles = Array.from({ length: BUCKETS }, (_, i) => join(work, `${String(i).padStart(2, '0')}.jsonl`))
    const flush = (i: number): void => {
      if (!buckets[i]!.length)
        return
      appendFileSync(bucketFiles[i]!, `${buckets[i]!.join('\n')}\n`)
      buckets[i] = []
    }
    const histogram = new Map<number, number>()
    let candidates = 0
    let skipped = 0
    const misplaced: Record<string, number> = {}
    const input = payload.input ?? overturePlacesPath(payload.overtureRelease)
    const source = duckdbRows<PoiRow & { misplaced: boolean }>(misplacedPoisSql(poiRowsSql(input, [...wanted], payload.minConfidence, payload.bounds)), { s3: input.startsWith('s3://') })
    for await (const row of source) {
      const country = placeCountry(row, wanted)
      if (country && row.misplaced) {
        misplaced[country] = (misplaced[country] ?? 0) + 1
        continue
      }
      const doc = country ? toPoiDocument(row, country) : null
      if (!doc) {
        skipped++
        continue
      }
      candidates++
      histogram.set(doc.importance, (histogram.get(doc.importance) ?? 0) + 1)
      const i = bucketOf(doc.id)
      buckets[i]!.push(JSON.stringify(doc))
      if (buckets[i]!.length >= 5_000)
        flush(i)
      if (candidates % 1_000_000 === 0)
        log.info(`[job] BuildPoisJob: ${candidates.toLocaleString()} candidates`)
    }
    for (let i = 0; i < BUCKETS; i++) flush(i)

    // Pass 2: the cut-off, then each bucket sorted by id.
    const minImportance = importanceCutoff(histogram, payload.maxDocuments)
    const counts: Record<string, number> = {}
    const categories: Record<string, number> = {}
    const seen = new Set<string>()
    const out = join(payload.outDir, 'pois.jsonl.zst')
    let written = 0
    const kept = async function* (): AsyncGenerator<string> {
      for (const file of bucketFiles) {
        if (!existsSync(file))
          continue
        const docs: StreetImportDocument[] = []
        for (const line of readFileSync(file, 'utf8').split('\n')) {
          if (!line)
            continue
          const doc = JSON.parse(line) as StreetImportDocument
          if (doc.importance >= minImportance && !seen.has(doc.id)) {
            seen.add(doc.id)
            docs.push(doc)
          }
        }
        docs.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0))
        for (const doc of docs) {
          counts[doc.country] = (counts[doc.country] ?? 0) + 1
          categories[doc.category!] = (categories[doc.category!] ?? 0) + 1
          written++
          yield JSON.stringify(doc)
        }
      }
    }
    const { sha256 } = await writeZstdLines(kept(), out)
    const report: PoisReport = {
      overtureRelease: payload.overtureRelease,
      file: out,
      pois: written,
      candidates,
      minImportance,
      minConfidence: payload.minConfidence,
      maxDocuments: payload.maxDocuments,
      counts: Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))),
      categories: Object.fromEntries(Object.entries(categories).sort(([a, x], [b, y]) => y - x || a.localeCompare(b))),
      skipped,
      misplaced: Object.fromEntries(Object.entries(misplaced).sort(([a], [b]) => a.localeCompare(b))),
      sha256,
      builtAt: new Date().toISOString(),
    }
    writeFileSync(join(payload.outDir, 'pois.report.json'), `${JSON.stringify(report, null, 2)}\n`)
    return report
  }
  finally {
    rmSync(work, { recursive: true, force: true })
  }
}

export default new Job({
  name: 'BuildPoisJob',
  description: 'Build the Tier 1 point-of-interest documents from the Overture places theme (#145)',
  queue: 'builds',
  tries: 1,
  timeout: 4 * 60 * 60,

  async handle(payload: BuildPoisPayload) {
    const started = performance.now()
    const report = await buildPois(payload)
    log.info(`[job] BuildPoisJob wrote ${report.file}: ${report.pois.toLocaleString()} of ${report.candidates.toLocaleString()} candidates (importance >= ${report.minImportance}) in ${((performance.now() - started) / 1000).toFixed(1)} s`)
  },
})
