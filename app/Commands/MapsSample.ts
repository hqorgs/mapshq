// `buddy maps:sample`: build a small local release from real data, for development (#15).
// Cuts one area out of the pinned Overture release, runs the same stage, conflate
// and cluster steps as `maps:build`, builds the Tier 2 store, and writes both tiers
// to <artifacts>/<release>. Needs network once; `buddy maps:load` then serves it.
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { path } from '@stacksjs/path'
import { ExitCode } from '@stacksjs/types'
import type { CoverageMatrix } from '../../database/data/coverage-matrix.schema'
import matrix from '../../database/data/coverage-matrix.json'
import { coverageLevel } from '../Coverage/level'
import { buildConfig } from '../Data/BuildProgress'
import { clusterCountry, emitShards, shardFile, shardOf, tier2InputFile } from '../Data/Clustering'
import { conflateCountry } from '../Data/Conflation'
import { buildCountryShapes } from '../Data/CountryShapes'
import { duckdbExec, duckdbRows } from '../Data/duckdb'
import { buildLocalityTable, conflatedRegions, municipalitySourceOf } from '../Data/LocalityTable'
import { buildCountryPostcodes, readPostcodeUnits } from '../Data/Postcodes'
import { sourceTable } from '../Data/SourcePriority'
import { resolveSourceSlug, SOURCE_MAPPINGS } from '../Data/sources'
import { OVERTURE_DATASETS } from '../Data/sources/overture'
import { downloadTigerLayer, STATE_BY_FIPS, tigerCacheDir } from '../Data/sources/tiger'
import { quoteSql, stageCountry } from '../Data/Staging'
import { buildBoundaryIndex } from '../Data/Boundaries'
import { poiSourceSlug } from '../Data/Pois'
import { buildTimezoneIndex } from '../Data/Timezones'
import { buildPlaces } from '../Jobs/BuildPlacesJob'
import { buildPois } from '../Jobs/BuildPoisJob'
import { INGESTED_STATUSES } from '../Jobs/StageSourceJob'
import CountryCoverage from '../Models/CountryCoverage'
import DataSource from '../Models/DataSource'
import IndexBuild from '../Models/IndexBuild'
import { writeReleaseManifest } from '../Data/Publish'
import { buildRedirects } from '../Search/idStability'
import { activateRelease, readPointer, releaseDir, writeReleaseInfo } from '../Search/release'
import { buildAddressStore, groupStagedRows, stagedRowsSql } from '../Search/tier2/build'

/** Paris 8e: dense, mixed street types, and the reference query `75008 rue de`. */
export const DEFAULT_SAMPLE_BBOX: [number, number, number, number] = [2.295, 48.866, 2.327, 48.884]

const COVERAGE_MATRIX = matrix as unknown as CoverageMatrix

interface Options { country: string, bbox?: string, release: string, overture?: string, load?: boolean, fresh?: boolean, previous?: string, pois?: boolean }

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

/** Per Overture dataset, the latest update its records carry: the publisher's last update a credit line names. */
export function datasetDatesSql(input: string): string {
  return `SELECT s.dataset AS dataset, max(s.update_time)::VARCHAR AS updated
FROM (SELECT unnest(sources) AS s FROM read_parquet(${quoteSql(input)}))
WHERE s.dataset IS NOT NULL
GROUP BY ALL`
}

/** Upserts the sample's `IndexBuild` and its country's `CountryCoverage` row. */
async function recordSampleBuild(release: string, country: string, counts: { addressPoints: number, interpolated: number, streets: number, places: number, postcodes: number, sources: string[] }): Promise<void> {
  const finishedAt = new Date().toISOString().replace('T', ' ').slice(0, 19)
  const existing = IndexBuild.where('release', release).first()
  if (existing)
    await existing.update({ status: 'emitting', finishedAt })
  const build = existing ?? await IndexBuild.create({ release, status: 'emitting', startedAt: finishedAt, finishedAt })
  const row = {
    index_build_id: build.id as number,
    country,
    addressPoints: counts.addressPoints,
    streets: counts.streets,
    places: counts.places,
    postcodes: counts.postcodes,
    interpolated: counts.interpolated,
    level: coverageLevel(counts),
    sources: JSON.stringify(counts.sources),
  }
  const prior = CountryCoverage.where('index_build_id', build.id).where('country', country).first()
  if (prior) await prior.update(row)
  else await CountryCoverage.create(row)
}

export default defineCommand((cli) => {
  cli
    .command('maps:sample', 'Build a small local index release from real data, for development')
    .option('--country <code>', 'ISO alpha-2 country of the area', { default: 'FR' })
    .option('--bbox <w,s,e,n>', 'Area to cut out (default: Paris 8e)')
    .option('--release <id>', 'Release id to write under the artifacts path', { default: 'sample' })
    .option('--overture <version>', 'Overture release (default: config.mapshq.build.overtureRelease)')
    .option('--load', 'Make it the active release afterwards (like buddy maps:load)')
    .option('--previous <id>', 'Release to write id redirects against (default: the active release, when it is another one)')
    .option('--fresh', 'Discard an earlier sample build and start again')
    .option('--pois', 'Add the area\'s points of interest from Overture places (default: on when config.mapshq.poi.enabled)')
    .action(async (options: Options) => {
      try {
        const country = options.country.toUpperCase()
        const bbox = options.bbox ? parseBbox(options.bbox) : DEFAULT_SAMPLE_BBOX
        const version = options.overture ?? buildConfig().overtureRelease
        const mapping = SOURCE_MAPPINGS['overture-addresses']!
        const buildDir = join(buildConfig().dir, `sample-${options.release}`)
        const outDir = releaseDir(options.release)
        if (options.fresh)
          rmSync(buildDir, { recursive: true, force: true })
        mkdirSync(join(buildDir, 'input'), { recursive: true })

        const sources = DataSource.all()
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
        await stageCountry({
          buildDir,
          mapping,
          country,
          version,
          input,
          blockedSlugs: sources.filter(s => !(INGESTED_STATUSES as readonly string[]).includes(s.status as string)).map(s => s.slug as string),
          knownSlugs: new Set(sources.map(s => s.slug as string)),
        })
        const { report: conflated } = await conflateCountry({ buildDir, country, sources: sourceTable(sources.map(s => ({ slug: s.slug as string, provider: s.provider as string }))) })
        // Each street's municipality (#29), for a country with a source: only the states the sample covers.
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
            const localities = await buildLocalityTable({ buildDir, country, version: vintage, files: downloads.files })
            log.info(`Localities: ${localities.streetsNamed.toLocaleString()} of ${localities.streets.toLocaleString()} streets placed in a municipality from ${municipal.name} ${vintage}`)
            municipalities = { slug: municipal.slug, version: vintage }
          }
        }
        await clusterCountry({ buildDir, country })
        await emitShards(buildDir, [country])
        const { report: postcodes } = await buildCountryPostcodes({ buildDir, country })

        // 3. Both tiers into the release directory.
        rmSync(outDir, { recursive: true, force: true })
        mkdirSync(outDir, { recursive: true })
        const shard = shardOf(country)
        copyFileSync(shardFile(buildDir, shard), join(outDir, `streets-${shard}.jsonl.zst`))
        // The country's places (#29), so "paris" or "lyon" answers with the place itself.
        const places = await buildPlaces({ countries: [country], outDir: join(buildDir, 'places'), cacheDir: join(buildConfig().dir, 'sources', 'geonames') })
        copyFileSync(places.file, join(outDir, `places-${shard}.jsonl.zst`))
        // The area's points of interest (#145), so `types=poi` answers once POIs are switched on.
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
        // Its postcode areas (#30), so "75008" or "SW1A" answers with the area.
        copyFileSync(postcodes.docsFile, join(outDir, `postcodes-${shard}.jsonl.zst`))
        // Country outlines for the coverage map (#128): every country the report lists.
        try {
          const outlines = await buildCountryShapes({ codes: [...COVERAGE_MATRIX.countries.map(c => c.code), country], outDir, cacheDir: join(buildConfig().dir, 'sources', 'natural-earth') })
          if (outlines.missing.length)
            log.warn(`No Natural Earth outline for ${outlines.missing.join(', ')}; the coverage map leaves them out`)
        }
        catch (error) {
          log.warn(`No country outlines in this release, so the coverage page shows no map: ${error instanceof Error ? error.message : String(error)}`)
        }
        // The worldwide timezone index (#154), so /v1/timezone answers locally.
        try {
          const timezones = await buildTimezoneIndex({ outDir, cacheDir: join(buildConfig().dir, 'sources', 'timezones') })
          log.info(`Timezone index: ${timezones.zones} zones from timezone-boundary-builder ${timezones.version}`)
        }
        catch (error) {
          log.warn(`No timezone index in this release, so /v1/timezone answers unavailable: ${error instanceof Error ? error.message : String(error)}`)
        }
        // The country's boundaries around the sample (#155), so /v1/boundaries answers locally.
        try {
          const boundaries = await buildBoundaryIndex({ outDir, cacheDir: join(buildConfig().dir, 'sources', 'boundaries'), release: version, countries: [country], bbox: [bbox[0]!, bbox[1]!, bbox[2]!, bbox[3]!] })
          log.info(`Boundary index: ${boundaries.divisions.toLocaleString()} divisions from Overture ${boundaries.version}`)
        }
        catch (error) {
          log.warn(`No boundary index in this release, so /v1/boundaries answers unavailable: ${error instanceof Error ? error.message : String(error)}`)
        }
        const { manifest } = await buildAddressStore(groupStagedRows(duckdbRows(stagedRowsSql(tier2InputFile(buildDir, country)))), { outDir, shard: country.toLowerCase(), release: options.release, ...(postcodes.unitsFile ? { postcodes: readPostcodeUnits(postcodes.unitsFile) } : {}) }) // Tier 2 shards are per country

        // What the release was built from, for credit-line dates (#44).
        const downloaded = new Date().toISOString().slice(0, 10)
        const dates: Record<string, { version: string, updated?: string, downloaded: string }> = {}
        for await (const { dataset, updated } of duckdbRows<{ dataset: string, updated: string | null }>(datasetDatesSql(input))) {
          const slug = resolveSourceSlug(OVERTURE_DATASETS[country] ?? [], dataset)
          if (!slug)
            continue
          const prev = dates[slug]?.updated
          dates[slug] = { version, downloaded, ...(updated && (!prev || updated > prev) ? { updated } : prev ? { updated: prev } : {}) }
        }
        for (const slug of new Set(Object.keys(places.counts).map(c => `geonames-${c.toLowerCase()}`)))
          dates[slug] = { version: downloaded, downloaded }
        if (pois)
          dates[pois.slug] = { version, downloaded }
        if (municipalities)
          dates[municipalities.slug] = { version: municipalities.version, downloaded }
        writeReleaseInfo(outDir, { release: options.release, builtAt: new Date().toISOString(), sources: dates })

        // The build and its counts as rows, as `buddy maps:build` records them (#19), so the
        // coverage page (#128) describes a sample release like any other. A sample skips the
        // release gate (#40), so its build stops at `emitting`.
        await recordSampleBuild(options.release, country, {
          addressPoints: manifest.addresses,
          interpolated: conflated.interpolated ?? 0,
          streets: manifest.streets,
          places: places.counts[country] ?? 0,
          postcodes: postcodes.level === 'unit' ? postcodes.units : postcodes.areas,
          sources: Object.keys(dates),
        })

        // Ids the previous release issued that this one no longer serves (#58).
        const previous = options.previous ?? readPointer()?.release
        if (previous && previous !== options.release && existsSync(releaseDir(previous))) {
          const counts = buildRedirects(releaseDir(previous), outDir, { release: options.release, previous })
          log.info(`Redirects from ${previous}: ${counts.kept.toLocaleString()} ids kept, ${counts.moved.toLocaleString()} merged, ${counts.gone.toLocaleString()} removed, ${counts.carried.toLocaleString()} carried forward`)
        }

        // The manifest (#39), last: every file above with its checksum, so the sample can be
        // verified (`maps:verify`), gated (`maps:gate`) and installed like a built release.
        const recorded = IndexBuild.where('release', options.release).first()!
        const releaseManifest = await writeReleaseManifest(recorded, outDir)
        log.info(`Manifest: ${releaseManifest.files.length} files`)

        if (options.load)
          await activateRelease(options.release, outDir)
        log.success(`Release ${options.release} in ${outDir}: ${manifest.streets.toLocaleString()} streets, ${manifest.addresses.toLocaleString()} addresses, ${places.places.toLocaleString()} places, ${pois ? `${pois.count.toLocaleString()} points of interest, ` : ''}${postcodes.areas.toLocaleString()} postcode areas${postcodes.units ? ` and ${postcodes.units.toLocaleString()} unit postcodes` : ''}${options.load ? ', now active' : `; run buddy maps:load --release ${options.release}`}`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})

