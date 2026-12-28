// `buddy maps:sample`: build a small local release from real data, for development (#15).
// Cuts one area (or `--preset global` across all 27 approved Overture launch countries
// plus worldwide GeoNames places) out of the pinned Overture release, runs the same
// stage, conflate and cluster steps as `maps:build`, builds the Tier 2 store, and
// writes both tiers to <artifacts>/<release>. Needs network once; `buddy maps:load`
// (or `--load`) then serves it.
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { path } from '@stacksjs/path'
import { ExitCode } from '@stacksjs/types'
import type { CoverageMatrix } from '../../database/data/coverage-matrix.schema'
import matrix from '../../database/data/coverage-matrix.json'
import { GLOBAL_GEONAMES_SOURCE } from '../../database/seeders/DataSourceSeeder'
import { coverageLevel } from '../Coverage/level'
import { buildConfig } from '../Data/BuildProgress'
import { clusterCountry, emitShards, shardFile, shardOf, streetOnlyFile, tier2InputFile } from '../Data/Clustering'
import { conflateCountry } from '../Data/Conflation'
import { buildCountryShapes } from '../Data/CountryShapes'
import { duckdbExec, duckdbRows } from '../Data/duckdb'
import { buildLocalityTable, conflatedRegions, municipalitySourceOf } from '../Data/LocalityTable'
import { writePhSampleRelease } from '../Data/PhSample'
import { buildCountryPostcodes, readPostcodeUnits } from '../Data/Postcodes'
import { postTownsFile } from '../Data/PostTowns'
import { settlementsOf } from '../Data/Settlements'
import { sourceTable } from '../Data/SourcePriority'
import { resolveSourceSlug, SOURCE_MAPPINGS } from '../Data/sources'
import { OVERTURE_DATASETS } from '../Data/sources/overture'
import { STATE_BY_FIPS, tigerCacheDir } from '../Data/sources/tiger'
import { downloadTigerLayer } from '../Data/TigerDownload'
import { quoteSql, stageCountry } from '../Data/Staging'
import { streetNamesFor } from '../Data/StreetNames'
import { buildBoundaryIndex } from '../Data/Boundaries'
import { poiSourceSlug } from '../Data/Pois'
import { buildTimezoneIndex } from '../Data/Timezones'
import { buildPlaces, recordPlaceCoverage } from '../Jobs/BuildPlacesJob'
import { buildPois } from '../Jobs/BuildPoisJob'
import { INGESTED_STATUSES } from '../Jobs/StageSourceJob'
import CountryCoverage from '../Models/CountryCoverage'
import DataSource from '../Models/DataSource'
import IndexBuild from '../Models/IndexBuild'
import { writeReleaseManifest } from '../Data/Publish'
import { createStreetIndex } from '../Search/engine'
import { buildRedirects } from '../Search/idStability'
import { MemoryStreetIndex } from '../Search/MemoryStreetIndex'
import { activateRelease, loadRelease, readPointer, releaseDir, writeReleaseInfo } from '../Search/release'
import { assertPointerChangeAllowed } from '../Support/environment'
import { buildAddressStore, groupStagedRows, stagedRowsSql, streetPointsOf, streetPointsSql } from '../Search/tier2/build'

/** Paris 8e: dense, mixed street types, and the reference query `75008 rue de`. */
export const DEFAULT_SAMPLE_BBOX: [number, number, number, number] = [2.295, 48.866, 2.327, 48.884]

export interface SampleArea {
  country: string
  label: string
  bboxes: Array<[number, number, number, number]>
}

/**
 * Iconic metro areas across every approved Overture launch country (27 countries across
 * North America and Europe), sized so a single DuckDB scan extracts ~150K–250K real
 * rooftop addresses in one fast pass while fitting comfortably in Typesense's RAM budget.
 */
export const GLOBAL_SAMPLE_AREAS: SampleArea[] = [
  { country: 'US', label: 'Boston, San Francisco & Washington DC', bboxes: [[-71.090, 42.340, -71.055, 42.365], [-122.430, 37.770, -122.395, 37.800], [-77.050, 38.885, -77.015, 38.910]] },
  { country: 'CA', label: 'Toronto & Montreal', bboxes: [[-79.405, 43.635, -79.365, 43.665], [-73.585, 45.490, -73.545, 45.520]] },
  { country: 'MX', label: 'Mexico City', bboxes: [[-99.180, 19.410, -99.130, 19.445]] },
  { country: 'AT', label: 'Vienna', bboxes: [[16.350, 48.195, 16.395, 48.220]] },
  { country: 'BE', label: 'Brussels', bboxes: [[4.335, 50.835, 4.375, 50.860]] },
  { country: 'CH', label: 'Zurich', bboxes: [[8.520, 47.360, 8.560, 47.385]] },
  { country: 'CZ', label: 'Prague', bboxes: [[14.405, 50.070, 14.445, 50.095]] },
  { country: 'DE', label: 'Berlin & Hamburg', bboxes: [[13.365, 52.508, 13.415, 52.532], [9.975, 53.542, 10.015, 53.562]] },
  { country: 'DK', label: 'Copenhagen', bboxes: [[12.555, 55.668, 12.595, 55.692]] },
  { country: 'EE', label: 'Tallinn', bboxes: [[24.725, 59.425, 24.775, 59.450]] },
  { country: 'ES', label: 'Madrid', bboxes: [[-3.720, 40.405, -3.680, 40.430]] },
  { country: 'FI', label: 'Helsinki', bboxes: [[24.920, 60.160, 24.965, 60.185]] },
  { country: 'FO', label: 'Tórshavn', bboxes: [[-6.810, 61.995, -6.740, 62.035]] },
  { country: 'FR', label: 'Paris 8e', bboxes: [DEFAULT_SAMPLE_BBOX] },
  { country: 'GL', label: 'Nuuk', bboxes: [[-51.780, 64.155, -51.660, 64.205]] },
  { country: 'HR', label: 'Zagreb', bboxes: [[15.960, 45.800, 16.000, 45.825]] },
  { country: 'IS', label: 'Reykjavík', bboxes: [[-21.965, 64.130, -21.895, 64.158]] },
  { country: 'IT', label: 'Rome & Milan', bboxes: [[12.465, 41.885, 12.505, 41.912], [9.170, 45.455, 9.210, 45.480]] },
  { country: 'LT', label: 'Vilnius', bboxes: [[25.260, 54.675, 25.305, 54.700]] },
  { country: 'LU', label: 'Luxembourg City', bboxes: [[6.110, 49.595, 6.155, 49.625]] },
  { country: 'LV', label: 'Riga', bboxes: [[24.095, 56.940, 24.140, 56.965]] },
  { country: 'NL', label: 'Amsterdam', bboxes: [[4.875, 52.360, 4.915, 52.385]] },
  { country: 'NO', label: 'Oslo', bboxes: [[10.725, 59.905, 10.770, 59.930]] },
  { country: 'PL', label: 'Warsaw', bboxes: [[20.990, 52.218, 21.035, 52.245]] },
  { country: 'RS', label: 'Belgrade', bboxes: [[20.440, 44.800, 20.485, 44.828]] },
  { country: 'SI', label: 'Ljubljana', bboxes: [[14.490, 46.040, 14.530, 46.068]] },
  { country: 'SK', label: 'Bratislava', bboxes: [[17.095, 48.135, 17.140, 48.162]] },
]

const COVERAGE_MATRIX = matrix as unknown as CoverageMatrix

interface Options {
  country: string
  preset?: string
  bbox?: string
  release: string
  overture?: string
  load?: boolean
  fresh?: boolean
  ifNarrow?: boolean
  previous?: string
  pois?: boolean
}

export function parseBbox(raw: string): [number, number, number, number] {
  const parts = raw.split(',').map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isFinite(n)) || parts[0]! >= parts[2]! || parts[1]! >= parts[3]!)
    throw new Error(`--bbox must be west,south,east,north, got ${raw}`)
  return parts as [number, number, number, number]
}

/**
 * The Overture rows of `country` inside `bbox`, copied once to a local Parquet
 * file. The release's file metadata goes with them (staging reads Overture's
 * `schema_versions` from it to pick the mapping).
 */
export function extractSql(input: string, country: string, bbox: readonly number[], out: string, metadata: Readonly<Record<string, string>> = {}): string {
  const [w, s, e, n] = bbox
  const kv = Object.entries(metadata).map(([k, v]) => `${k}: ${quoteSql(v)}`).join(', ')
  return `COPY (
  SELECT * FROM read_parquet(${quoteSql(input)}, hive_partitioning = 1)
  WHERE country = ${quoteSql(country)}
    AND bbox.xmin BETWEEN ${w} AND ${e} AND bbox.ymin BETWEEN ${s} AND ${n}
) TO ${quoteSql(out)} (FORMAT parquet, COMPRESSION zstd${kv ? `, KV_METADATA {${kv}}` : ''})`
}

/** Single-pass DuckDB extraction across multiple countries and bounding boxes. */
export function extractMultiSql(input: string, areas: readonly SampleArea[], out: string, metadata: Readonly<Record<string, string>> = {}): string {
  const clauses = areas.flatMap(area =>
    area.bboxes.map(([w, s, e, n]) =>
      `(country = ${quoteSql(area.country)} AND bbox.xmin BETWEEN ${w} AND ${e} AND bbox.ymin BETWEEN ${s} AND ${n})`,
    ),
  )
  const kv = Object.entries(metadata).map(([k, v]) => `${k}: ${quoteSql(v)}`).join(', ')
  return `COPY (
  SELECT * FROM read_parquet(${quoteSql(input)}, hive_partitioning = 1)
  WHERE ${clauses.join('\n     OR ')}
) TO ${quoteSql(out)} (FORMAT parquet, COMPRESSION zstd${kv ? `, KV_METADATA {${kv}}` : ''})`
}

/** Per Overture dataset, the latest update its records carry: the publisher's last update a credit line names. */
export function datasetDatesSql(input: string): string {
  return `SELECT s.dataset AS dataset, max(s.update_time)::VARCHAR AS updated
FROM (SELECT unnest(sources) AS s FROM read_parquet(${quoteSql(input)}))
WHERE s.dataset IS NOT NULL
GROUP BY ALL`
}

async function upsertSampleBuild(release: string): Promise<number> {
  const finishedAt = new Date().toISOString().replace('T', ' ').slice(0, 19)
  const existing = await IndexBuild.where('release', release).first()
  if (existing)
    await existing.update({ status: 'emitting', finishedAt })
  const build = existing ?? await IndexBuild.create({ release, status: 'emitting', startedAt: finishedAt, finishedAt })
  return build.id as number
}

/** Upserts the sample's `IndexBuild` and one country's `CountryCoverage` row. */
async function recordSampleCountry(buildId: number, country: string, counts: { addressPoints: number, interpolated: number, streets: number, places: number, postcodes: number, sources: string[] }): Promise<void> {
  const row = {
    index_build_id: buildId,
    country,
    addressPoints: counts.addressPoints,
    streets: counts.streets,
    places: counts.places,
    postcodes: counts.postcodes,
    interpolated: counts.interpolated,
    level: coverageLevel(country, counts),
    sources: JSON.stringify(counts.sources),
  }
  const prior = await CountryCoverage.where('index_build_id', buildId).where('country', country).first()
  if (prior) await prior.update(row)
  else await CountryCoverage.create(row)
}

/** Returns the count of covered countries in the currently active release. */
async function activeReleaseCoverageCount(): Promise<{ covered: number, release: string | null }> {
  const pointer = readPointer()
  if (!pointer?.release)
    return { covered: 0, release: null }
  const build = await db.selectFrom('index_builds').select(['id']).where('release', '=', pointer.release).executeTakeFirst() as { id: number } | undefined
  if (!build)
    return { covered: 0, release: pointer.release }
  const rows = await db.selectFrom('country_coverages').select(['country']).where('index_build_id', '=', build.id).execute() as Array<{ country: string }>
  return { covered: rows.length, release: pointer.release }
}

async function activateWithEngine(release: string, outDir: string): Promise<void> {
  const index = createStreetIndex(config.mapshq.engine)
  if (!(index instanceof MemoryStreetIndex)) {
    const loaded = await loadRelease(index, release, outDir)
    log.info(`Loaded ${loaded.documents.toLocaleString()} documents into ${config.mapshq.engine}`)
  }
  await activateRelease(release, outDir)
}

export default defineCommand((cli) => {
  cli
    .command('maps:sample', 'Build a local or multi-country sample index release from real data')
    .option('--country <code>', 'ISO alpha-2 country of the area', { default: 'FR' })
    .option('--preset <name>', 'Preset: single (default), ph (compact offline Philippines sample), or global (27 Overture countries + worldwide GeoNames places)')
    .option('--bbox <w,s,e,n>', 'Area to cut out (default: Paris 8e)')
    .option('--release <id>', 'Release id to write under the artifacts path', { default: 'sample' })
    .option('--overture <version>', 'Overture release (default: config.mapshq.build.overtureRelease)')
    .option('--load', 'Load into the search engine and make it the active release afterwards')
    .option('--if-narrow', 'Only run when the active release covers fewer than 10 countries (fast no-op otherwise)')
    .option('--previous <id>', 'Release to write id redirects against (default: the active release, when it is another one)')
    .option('--fresh', 'Discard an earlier sample build and start again')
    .option('--pois', 'Add the area\'s points of interest from Overture places (default: on when config.mapshq.poi.enabled)')
    .action(async (options: Options) => {
      try {
        if (options.load)
          assertPointerChangeAllowed('maps:sample --load', options.release)
        if (options.ifNarrow) {
          const current = await activeReleaseCoverageCount()
          if (current.covered >= 10) {
            log.info(`Active release ${current.release} already covers ${current.covered} countries; skipping (--if-narrow)`)
            process.exitCode = ExitCode.Success
            return
          }
          log.info(`Active release ${current.release ?? 'none'} covers ${current.covered} countries (< 10); building ${options.release}`)
        }

        const preset = (options.preset ?? '').toLowerCase()
        const isGlobal = preset === 'global'
        const version = options.overture ?? buildConfig().overtureRelease
        const mapping = SOURCE_MAPPINGS['overture-addresses']!
        const buildDir = join(buildConfig().dir, `sample-${options.release}`)
        const outDir = releaseDir(options.release)
        if (options.fresh)
          rmSync(buildDir, { recursive: true, force: true })

        // Compact offline Philippines sample release (#406): no DuckDB or network download needed.
        if (preset === 'ph') {
          const summary = await writePhSampleRelease(outDir, options.release)
          const buildId = await upsertSampleBuild(options.release)
          await recordSampleCountry(buildId, 'PH', {
            addressPoints: summary.addresses,
            interpolated: 0,
            streets: summary.streets,
            places: summary.places,
            postcodes: summary.postcodes,
            sources: summary.sources,
          })
          const recorded = (await IndexBuild.where('release', options.release).first())!
          const releaseManifest = await writeReleaseManifest(recorded, outDir)
          log.info(`Manifest: ${releaseManifest.files.length} files`)
          if (options.load)
            await activateWithEngine(options.release, outDir)
          log.success(`Philippines sample release ${options.release} in ${outDir}: ${summary.streets.toLocaleString()} streets, ${summary.addresses.toLocaleString()} addresses, ${summary.places.toLocaleString()} places and barangays${options.load ? ', now active' : `; run buddy maps:load --release ${options.release}`}`)
          process.exitCode = ExitCode.Success
          return
        }

        mkdirSync(join(buildDir, 'input'), { recursive: true })

        // Ensure the approved worldwide GeoNames S30 source exists for global builds.
        if (isGlobal) {
          const { slug: globalSlug, ...globalValues } = GLOBAL_GEONAMES_SOURCE
          await DataSource.updateOrCreate({ slug: globalSlug }, { ...globalValues })
        }

        const sources = await DataSource.all()
        const blockedSlugs = sources.filter(s => !(INGESTED_STATUSES as readonly string[]).includes(s.status as string)).map(s => s.slug as string)
        const knownSlugs = new Set(sources.map(s => s.slug as string))
        const approvedSlugs = new Set([...knownSlugs].filter(slug => !blockedSlugs.includes(slug)))
        const streetNamesCache = join(buildConfig().dir, 'sources', 'street-names')
        const priorityTable = sourceTable(sources.map(s => ({ slug: s.slug as string, provider: s.provider as string })))

        if (!isGlobal) {
          const country = options.country.toUpperCase()
          const bbox = options.bbox ? parseBbox(options.bbox) : DEFAULT_SAMPLE_BBOX
          if (!sources.some(s => s.provider === 'overture' && s.country === country && (INGESTED_STATUSES as readonly string[]).includes(s.status as string)))
            throw new Error(`no approved Overture source for ${country} in DataSource; run the DataSource seeder first`)

          // 1. Cut the area out of the release, once.
          const input = join(buildDir, 'input', `overture-${version}.parquet`)
          if (!existsSync(input)) {
            log.info(`Extracting ${country} ${bbox.join(',')} from Overture ${version}`)
            const kv = await Array.fromAsync(duckdbRows<{ v: string }>(`SELECT decode(value) AS v FROM parquet_kv_metadata(${quoteSql(mapping.input(version))}) WHERE decode(key) = 'schema_versions' LIMIT 1`, { s3: true }))
            await duckdbExec(extractSql(mapping.input(version), country, bbox, input, kv[0] ? { schema_versions: kv[0].v } : {}), { s3: true })
          }
          const n = (await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*)::INTEGER AS n FROM read_parquet(${quoteSql(input)})`)))[0]?.n ?? 0
          if (!n)
            throw new Error(`no Overture addresses of ${country} inside ${bbox.join(',')}`)
          log.info(`${n.toLocaleString()} addresses in the area`)

          // 2. The build steps, as maps:build runs them.
          await stageCountry({ buildDir, mapping, country, version, input, blockedSlugs, knownSlugs })
          const postTowns = await postTownsFile({ country, cacheDir: join(buildConfig().dir, 'sources', 'geonames'), approved: approvedSlugs })
          const settlements = await settlementsOf({ country, cacheDir: join(buildConfig().dir, 'sources', 'geonames'), approved: approvedSlugs })
          const { report: conflated } = await conflateCountry({ buildDir, country, sources: priorityTable, postTowns, settlements })
          const municipal = municipalitySourceOf(country)
          let municipalities: { slug: string, version: string } | undefined
          if (municipal) {
            const vintage = buildConfig().tigerVintage
            const states = (await conflatedRegions(buildDir, country)).filter(code => Object.values(STATE_BY_FIPS).includes(code))
            if (!states.length) {
              log.warn(`Localities: the sample's addresses name no state, so no ${municipal.name} file is fetched and streets keep only their source localities`)
            }
            else {
              const root = buildConfig().dir
              const downloads = await downloadTigerLayer({ vintage, layer: municipal.layer, states, dir: tigerCacheDir(root.startsWith('/') ? root : path.projectPath(root), vintage, municipal.layer) })
              for (const file of downloads.older)
                log.warn(`TIGER ${vintage}: the server refuses state ${file.code}, so its ${file.vintage} file is used`)
              const localities = await buildLocalityTable({ buildDir, country, version: vintage, files: downloads.files })
              log.info(`Localities: ${localities.streetsNamed.toLocaleString()} of ${localities.streets.toLocaleString()} streets placed in a municipality from ${municipal.name} ${vintage}`)
              municipalities = { slug: municipal.slug, version: vintage }
            }
          }
          const streetNames = await streetNamesFor(country, approvedSlugs, streetNamesCache)
          await clusterCountry({ buildDir, country, streetNames })
          await emitShards(buildDir, [country])
          const { report: postcodes } = await buildCountryPostcodes({ buildDir, country })

          // 3. Both tiers into the release directory.
          rmSync(outDir, { recursive: true, force: true })
          mkdirSync(outDir, { recursive: true })
          const shard = shardOf(country)
          copyFileSync(shardFile(buildDir, shard), join(outDir, `streets-${shard}.jsonl.zst`))
          const places = await buildPlaces({ countries: [country], outDir: join(buildDir, 'places'), cacheDir: join(buildConfig().dir, 'sources', 'geonames'), languageNames: false, villages: false })
          copyFileSync(places.file, join(outDir, `places-${shard}.jsonl.zst`))
          let pois: { count: number, slug: string } | undefined
          if (options.pois ?? config.mapshq.poi.enabled) {
            try {
              const report = await buildPois({ countries: [country], overtureRelease: version, bounds: [bbox], outDir: join(buildDir, 'pois'), minConfidence: config.mapshq.poi.minConfidence, maxDocuments: config.mapshq.poi.maxDocuments })
              copyFileSync(report.file, join(outDir, `pois-${shard}.jsonl.zst`))
              pois = { count: report.pois, slug: poiSourceSlug(country) }
            }
            catch (error) {
              log.warn(`No points of interest in this release, so types=poi finds none: ${error instanceof Error ? error.message : String(error)}`)
            }
          }
          copyFileSync(postcodes.docsFile, join(outDir, `postcodes-${shard}.jsonl.zst`))
          try {
            const outlines = await buildCountryShapes({ codes: [...COVERAGE_MATRIX.countries.map(c => c.code), country], outDir, cacheDir: join(buildConfig().dir, 'sources', 'natural-earth') })
            if (outlines.missing.length)
              log.warn(`No Natural Earth outline for ${outlines.missing.join(', ')}; the coverage map leaves them out`)
          }
          catch (error) {
            log.warn(`No country outlines in this release, so the coverage page shows no map: ${error instanceof Error ? error.message : String(error)}`)
          }
          try {
            const timezones = await buildTimezoneIndex({ outDir, cacheDir: join(buildConfig().dir, 'sources', 'timezones') })
            log.info(`Timezone index: ${timezones.zones} zones from timezone-boundary-builder ${timezones.version}`)
          }
          catch (error) {
            log.warn(`No timezone index in this release, so /v1/timezone answers unavailable: ${error instanceof Error ? error.message : String(error)}`)
          }
          try {
            const boundaries = await buildBoundaryIndex({ outDir, cacheDir: join(buildConfig().dir, 'sources', 'boundaries'), release: version, countries: [country], bbox: [bbox[0]!, bbox[1]!, bbox[2]!, bbox[3]!] })
            log.info(`Boundary index: ${boundaries.divisions.toLocaleString()} divisions from Overture ${boundaries.version}`)
          }
          catch (error) {
            log.warn(`No boundary index in this release, so /v1/boundaries answers unavailable: ${error instanceof Error ? error.message : String(error)}`)
          }
          const { manifest } = await buildAddressStore(groupStagedRows(duckdbRows(stagedRowsSql(tier2InputFile(buildDir, country)))), { outDir, shard: country.toLowerCase(), release: options.release, streetPoints: streetPointsOf(duckdbRows(streetPointsSql(streetOnlyFile(buildDir, country)))), ...(postcodes.unitsFile ? { postcodes: readPostcodeUnits(postcodes.unitsFile) } : {}) })

          const downloaded = new Date().toISOString().slice(0, 10)
          const dates: Record<string, { version: string, updated?: string, downloaded: string }> = {}
          for await (const { dataset, updated } of duckdbRows<{ dataset: string, updated: string | null }>(datasetDatesSql(input))) {
            const slug = resolveSourceSlug(OVERTURE_DATASETS[country] ?? [], dataset)
            if (!slug) continue
            const prev = dates[slug]?.updated
            dates[slug] = { version, downloaded, ...(updated && (!prev || updated > prev) ? { updated } : prev ? { updated: prev } : {}) }
          }
          for (const slug of new Set(Object.values(places.sourcesByCountry)))
            dates[slug] = { version: downloaded, downloaded }
          if (pois) dates[pois.slug] = { version, downloaded }
          if (streetNames) dates[streetNames.slug] = { version: streetNames.downloaded, downloaded: streetNames.downloaded }
          if (municipalities) dates[municipalities.slug] = { version: municipalities.version, downloaded }
          writeReleaseInfo(outDir, { release: options.release, builtAt: new Date().toISOString(), sources: dates })

          const buildId = await upsertSampleBuild(options.release)
          await recordSampleCountry(buildId, country, {
            addressPoints: manifest.addresses,
            interpolated: conflated.interpolated ?? 0,
            streets: manifest.streets,
            places: places.counts[country] ?? 0,
            postcodes: postcodes.level === 'unit' ? postcodes.units : postcodes.areas,
            sources: Object.keys(dates),
          })

          const previous = options.previous ?? readPointer()?.release
          if (previous && previous !== options.release && existsSync(releaseDir(previous))) {
            const counts = await buildRedirects(releaseDir(previous), outDir, { release: options.release, previous })
            log.info(`Redirects from ${previous}: ${counts.kept.toLocaleString()} ids kept, ${counts.moved.toLocaleString()} merged, ${counts.gone.toLocaleString()} removed, ${counts.carried.toLocaleString()} carried forward`)
          }

          const recorded = (await IndexBuild.where('release', options.release).first())!
          const releaseManifest = await writeReleaseManifest(recorded, outDir)
          log.info(`Manifest: ${releaseManifest.files.length} files`)

          if (options.load)
            await activateWithEngine(options.release, outDir)
          log.success(`Release ${options.release} in ${outDir}: ${manifest.streets.toLocaleString()} streets, ${manifest.addresses.toLocaleString()} addresses, ${places.places.toLocaleString()} places, ${pois ? `${pois.count.toLocaleString()} points of interest, ` : ''}${postcodes.areas.toLocaleString()} postcode areas${postcodes.units ? ` and ${postcodes.units.toLocaleString()} unit postcodes` : ''}${options.load ? ', now active' : `; run buddy maps:load --release ${options.release}`}`)
          process.exitCode = ExitCode.Success
          return
        }

        // Global preset: extract all 27 approved Overture launch countries in one pass
        // + index worldwide GeoNames cities500 places across ~200+ countries.
        const eligibleAreas = GLOBAL_SAMPLE_AREAS.filter(area =>
          sources.some(s => s.provider === 'overture' && s.country === area.country && (INGESTED_STATUSES as readonly string[]).includes(s.status as string)),
        )
        const combinedInput = join(buildDir, 'input', `overture-${version}-global.parquet`)
        let hasOvertureInput = existsSync(combinedInput)
        if (!hasOvertureInput && eligibleAreas.length > 0) {
          try {
            log.info(`Extracting ${eligibleAreas.length} countries from Overture ${version} in one pass...`)
            const kv = await Array.fromAsync(duckdbRows<{ v: string }>(`SELECT decode(value) AS v FROM parquet_kv_metadata(${quoteSql(mapping.input(version))}) WHERE decode(key) = 'schema_versions' LIMIT 1`, { s3: true }))
            await duckdbExec(extractMultiSql(mapping.input(version), eligibleAreas, combinedInput, kv[0] ? { schema_versions: kv[0].v } : {}), { s3: true })
            hasOvertureInput = existsSync(combinedInput)
          }
          catch (error) {
            log.warn(`[global-sample] Overture extraction skipped (${error instanceof Error ? error.message : String(error)}); continuing with GeoNames worldwide places`)
          }
        }

        const downloaded = new Date().toISOString().slice(0, 10)
        const dates: Record<string, { version: string, updated?: string, downloaded: string }> = {}
        const builtCountries: string[] = []
        const perCountryStats = new Map<string, { addressPoints: number, interpolated: number, streets: number, postcodes: number, sources: string[] }>()

        rmSync(outDir, { recursive: true, force: true })
        mkdirSync(outDir, { recursive: true })

        if (hasOvertureInput) {
          for (const area of eligibleAreas) {
            const { country } = area
            try {
              const countRows = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*)::INTEGER AS n FROM read_parquet(${quoteSql(combinedInput)}) WHERE country = ${quoteSql(country)}`))
              const rowCount = countRows[0]?.n ?? 0
              if (!rowCount) {
                log.warn(`[global-sample] ${country} (${area.label}): 0 Overture rows inside bbox; skipping address build`)
                continue
              }
              const { report: staged } = await stageCountry({ buildDir, mapping, country, version, input: combinedInput, blockedSlugs, knownSlugs })
              if (!staged.rowsStaged) {
                log.warn(`[global-sample] ${country}: 0 rows kept after licence filter; skipping`)
                continue
              }
              const postTowns = await postTownsFile({ country, cacheDir: join(buildConfig().dir, 'sources', 'geonames'), approved: approvedSlugs })
              const settlements = await settlementsOf({ country, cacheDir: join(buildConfig().dir, 'sources', 'geonames'), approved: approvedSlugs })
              const { report: conflated } = await conflateCountry({ buildDir, country, sources: priorityTable, postTowns, settlements })
              const streetNames = await streetNamesFor(country, approvedSlugs, streetNamesCache)
              await clusterCountry({ buildDir, country, streetNames })
              const { report: postcodes } = await buildCountryPostcodes({ buildDir, country })
              copyFileSync(postcodes.docsFile, join(outDir, `postcodes-${country.toLowerCase()}.jsonl.zst`))
              const { manifest } = await buildAddressStore(
                groupStagedRows(duckdbRows(stagedRowsSql(tier2InputFile(buildDir, country)))),
                { outDir, shard: country.toLowerCase(), release: options.release, streetPoints: streetPointsOf(duckdbRows(streetPointsSql(streetOnlyFile(buildDir, country)))), ...(postcodes.unitsFile ? { postcodes: readPostcodeUnits(postcodes.unitsFile) } : {}) },
              )
              const countrySlugs = Object.keys(staged.sources)
              for (const slug of countrySlugs)
                dates[slug] = { version, downloaded }
              if (streetNames) {
                dates[streetNames.slug] = { version: streetNames.downloaded, downloaded: streetNames.downloaded }
                countrySlugs.push(streetNames.slug)
              }
              builtCountries.push(country)
              perCountryStats.set(country, {
                addressPoints: manifest.addresses,
                interpolated: conflated.interpolated ?? 0,
                streets: manifest.streets,
                postcodes: postcodes.level === 'unit' ? postcodes.units : postcodes.areas,
                sources: countrySlugs,
              })
              log.info(`[global-sample] ${country} (${area.label}): ${manifest.addresses.toLocaleString()} addresses, ${manifest.streets.toLocaleString()} streets`)
            }
            catch (error) {
              log.warn(`[global-sample] ${country} skipped: ${error instanceof Error ? error.message : String(error)}`)
            }
          }
        }

        if (builtCountries.length > 0) {
          const shards = await emitShards(buildDir, builtCountries)
          for (const shard of shards)
            copyFileSync(shard.file, join(outDir, `streets-${shard.shard}.jsonl.zst`))
        }

        // Build worldwide GeoNames places across all ~200+ countries (S30, CC BY 4.0).
        const places = await buildPlaces({
          countries: ['*'],
          outDir: join(buildDir, 'places'),
          cacheDir: join(buildConfig().dir, 'sources', 'geonames'), languageNames: false, villages: false,
        })
        copyFileSync(places.file, join(outDir, 'places.jsonl.zst'))
        for (const slug of new Set(Object.values(places.sourcesByCountry)))
          dates[slug] = { version: downloaded, downloaded }
        const placeCountries = Object.keys(places.counts)
        log.info(`[global-sample] GeoNames places: ${places.places.toLocaleString()} places across ${placeCountries.length} countries`)

        // Country outlines for every covered country + launch matrix country.
        try {
          const outlines = await buildCountryShapes({
            codes: [...COVERAGE_MATRIX.countries.map(c => c.code), ...builtCountries, ...placeCountries],
            outDir,
            cacheDir: join(buildConfig().dir, 'sources', 'natural-earth'),
          })
          log.info(`[global-sample] Country outlines: ${outlines.countries} countries`)
        }
        catch (error) {
          log.warn(`No country outlines in this release: ${error instanceof Error ? error.message : String(error)}`)
        }

        // Global timezone index (400+ IANA zones).
        try {
          const timezones = await buildTimezoneIndex({ outDir, cacheDir: join(buildConfig().dir, 'sources', 'timezones') })
          log.info(`[global-sample] Timezone index: ${timezones.zones} zones`)
        }
        catch (error) {
          log.warn(`No timezone index in this release: ${error instanceof Error ? error.message : String(error)}`)
        }

        writeReleaseInfo(outDir, { release: options.release, builtAt: new Date().toISOString(), sources: dates })

        // Record IndexBuild and real CountryCoverage rows for every built address country + every GeoNames country.
        const buildId = await upsertSampleBuild(options.release)
        for (const [country, stats] of perCountryStats) {
          const placeSlug = places.sourcesByCountry[country]
          const allSources = placeSlug ? [...new Set([...stats.sources, placeSlug])] : stats.sources
          await recordSampleCountry(buildId, country, {
            ...stats,
            places: places.counts[country] ?? 0,
            sources: allSources,
          })
        }
        await recordPlaceCoverage(buildId, places.counts, places.sourcesByCountry)

        const recorded = (await IndexBuild.where('release', options.release).first())!
        const releaseManifest = await writeReleaseManifest(recorded, outDir)
        log.info(`Manifest: ${releaseManifest.files.length} files`)

        if (options.load)
          await activateWithEngine(options.release, outDir)

        const totalAddrs = [...perCountryStats.values()].reduce((s, r) => s + r.addressPoints, 0)
        const totalStreets = [...perCountryStats.values()].reduce((s, r) => s + r.streets, 0)
        log.success(`Global release ${options.release}: ${builtCountries.length} rooftop countries (${totalAddrs.toLocaleString()} addresses, ${totalStreets.toLocaleString()} streets) + ${placeCountries.length} place countries (${places.places.toLocaleString()} places)${options.load ? ', now active' : ''}`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
