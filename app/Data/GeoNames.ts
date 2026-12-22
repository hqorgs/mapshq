/** GeoNames' tables on disk, downloaded once and shared by the place documents (#29) and locality populations (#36). */

import type { GeoNamesDataset } from 'ts-maps/gazetteer'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { downloadGeoNames } from 'ts-maps/gazetteer'

export type GeoNamesTables = Awaited<ReturnType<typeof downloadGeoNames>>

/** The table both use, so places and populations come from one download. */
export const GEONAMES_DATASET: GeoNamesDataset = 'cities500'

/** GeoNames tables, from the cache when this dataset was fetched before. */
export async function geonamesTables(cacheDir: string, dataset: GeoNamesDataset = GEONAMES_DATASET): Promise<GeoNamesTables> {
  const file = join(cacheDir, `${dataset}.json`)
  if (existsSync(file))
    return JSON.parse(readFileSync(file, 'utf8')) as GeoNamesTables
  const tables = await downloadGeoNames({ dataset })
  mkdirSync(dirname(file), { recursive: true })
  // Two countries' jobs can fetch at once: a half-written file must never be read.
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(tables))
  renameSync(tmp, file)
  return tables
}

/** The approved GeoNames `DataSource` slug a country's records count under; undefined when none may be ingested. */
export function geonamesSourceFor(country: string, approved: ReadonlySet<string>): string | undefined {
  const specific = `geonames-${country.toLowerCase()}`
  return approved.has(specific) ? specific : approved.has('geonames-global') ? 'geonames-global' : undefined
}
