import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { buildConfig, buildDir, enterStatus, failBuild, loadBuild, markStep, reportProgress } from '../Data/BuildProgress'
import { businessSourceRelease } from '../Data/BusinessHouses'
import { assertNoBuildCollisions, conflateCountry } from '../Data/Conflation'
import { blockPostcodes, POSTCODE_COUNTRIES, postcodeAreas, type PostcodeFiles, postcodeFiles } from '../Data/MissingPostcodes'
import { countryPlaces, geonamesSourceFor, isLivingPlace } from '../Data/GeoNames'
import { attachSourceReleases } from '../Data/Orchestration'
import { overturePlacesPath } from '../Data/Pois'
import { postTownsFile } from '../Data/PostTowns'
import { settlementsOf } from '../Data/Settlements'
import { POSTCODE_REGISTERS, type RegisterPostcodeFile, registerPostcodeFile } from '../Data/RegisterPostcodes'
import { writesVillages } from '../Data/SmallWords'
import { sourceTable } from '../Data/SourcePriority'
import { stagedRangesFile, tigerDir } from '../Data/TigerRanges'
import { fetchTigerLayer } from '../Data/TigerStaging'
import { placesNear, writesTownsTwice } from '../Data/TownSpellings'
import DataSource from '../Models/DataSource'
import SourceRelease from '../Models/SourceRelease'
import { INGESTED_STATUSES } from './StageSourceJob'

export interface ConflateCountryPayload {
  indexBuildId: number
  country: string
  /** The Overture release whose businesses give postcodes (#348); the pinned one when left out. */
  overtureRelease?: string
}

/** A register's postcode file as a source release of the build, recorded once. */
async function registerRelease({ country, version }: RegisterPostcodeFile): Promise<number> {
  const { slug, url } = POSTCODE_REGISTERS[country]!
  const source = DataSource.where('slug', slug).first()!
  const existing = SourceRelease.where('data_source_id', source.id).where('version', version).first()
  const release = existing ?? await SourceRelease.create({ dataSourceId: source.id, version, url, fetchedAt: new Date().toISOString() })
  return Number(release.id)
}

/**
 * Conflates one country's staged rows into one deduplicated address set
 * with stable street ids (#33), then checks the street ids of every
 * conflated country of the build for collisions. A conflated country is
 * skipped on rerun.
 */
export default new Job({
  name: 'ConflateCountryJob',
  description: 'Deduplicate one country across sources and assign stable street ids',
  queue: 'builds',
  tries: 2,
  backoff: [60],
  timeout: 4 * 60 * 60,

  async handle(payload: ConflateCountryPayload) {
    const build = loadBuild(payload.indexBuildId)
    const country = payload.country.toUpperCase()
    const dir = buildDir(build.release as string)
    const all = DataSource.all()
    const sources = sourceTable(all.map(s => ({ slug: s.slug as string, provider: s.provider as string })))
    const approved = new Set(all.filter(s => (INGESTED_STATUSES as readonly string[]).includes(s.status as string)).map(s => s.slug as string))

    await enterStatus(build, 'conflating')
    await markStep(build, country, 'conflating', 'running')
    try {
      const postTowns = await postTownsFile({ country, cacheDir: join(buildConfig().dir, 'sources', 'geonames'), approved })
      const isPlace = (writesTownsTwice(country) || writesVillages(country)) && geonamesSourceFor(country, approved)
        ? placesNear((await countryPlaces(join(buildConfig().dir, 'sources', 'geonames'), country)).places.filter(isLivingPlace))
        : undefined
      const settlements = await settlementsOf({ country, cacheDir: join(buildConfig().dir, 'sources', 'geonames'), approved })
      const register = await registerPostcodeFile({ country, cacheDir: join(buildConfig().dir, 'sources', 'postcodes'), approved })
      if (register)
        await attachSourceReleases(build.id as number, [await registerRelease(register)])
      let postcodes: PostcodeFiles | RegisterPostcodeFile | undefined = register
      if (POSTCODE_COUNTRIES[country]) {
        const overtureRelease = payload.overtureRelease ?? buildConfig().overtureRelease
        const businesses = await businessSourceRelease(country, overtureRelease)
        if (businesses !== null)
          await attachSourceReleases(build.id as number, [businesses])
        postcodes = await postcodeFiles({ country, cacheDir: join(buildConfig().dir, 'sources', 'geonames'), approved, ...(businesses === null ? {} : { businesses: { places: overturePlacesPath(overtureRelease), release: overtureRelease } }) })
      }
      // The United States' ranges are staged before this step, for the streets no address names (#270).
      if (country === 'US' && existsSync(stagedRangesFile(dir))) {
        const { files: [areas] } = await fetchTigerLayer(build.id as number, 'ZCTA520')
        postcodes ??= await blockPostcodes(country, stagedRangesFile(dir), join(tigerDir(dir), 'postcodes.parquet'), await postcodeAreas(areas!.path))
      }
      const { report, skipped } = await conflateCountry({
        buildDir: dir,
        country,
        sources,
        postTowns,
        ...(isPlace ? { isPlace } : {}),
        settlements,
        postcodes,
        onProgress: (percent, message) => reportProgress(build.id as number, percent, `conflating ${message}`),
      })
      const streets = await assertNoBuildCollisions(dir)
      await markStep(build, country, 'conflating', 'done')
      const pairs = report.pairs.slice(0, 10).map(p => `${p.kept} kept over ${p.removed}: ${p.rows.toLocaleString()}`).join('; ')
      if (report.postcodes) {
        const { missing, filled, checked, right, byArea = 0, areaChecked = 0, areaRight = 0 } = report.postcodes
        log.info(`[job] ConflateCountryJob ${country}: ${filled.toLocaleString()} of ${missing.toLocaleString()} rows without a postcode given one${checked ? `; the rule gives back ${(100 * right / checked).toFixed(2)}% of ${checked.toLocaleString()} known ones` : ''}${areaChecked ? `; ${byArea.toLocaleString()} by the area they lie in, which gives back ${(100 * areaRight / areaChecked).toFixed(2)}% of ${areaChecked.toLocaleString()}` : ''}`)
      }
      log.info(`[job] ConflateCountryJob ${country}${skipped ? ' (already conflated, skipped)' : ''}: ${report.rowsIn.toLocaleString()} rows, ${report.duplicatesRemoved.toLocaleString()} duplicates removed (${(report.duplicateRate * 100).toFixed(2)}%), ${report.ambiguous.toLocaleString()} ambiguous kept, ${report.addresses.toLocaleString()} addresses${report.streetOnly ? ` and ${report.streetOnly.toLocaleString()} street-only rows` : ''} on ${report.streets.toLocaleString()} streets; ${streets.toLocaleString()} street ids in the build, no collision${pairs ? `; ${pairs}` : ''}`)
    }
    catch (error) {
      await markStep(build, country, 'conflating', 'failed')
      await failBuild(build, error)
      throw error
    }
  },
})
