import { existsSync, rmSync } from 'node:fs'
import { log } from '@stacksjs/logging'
import { path } from '@stacksjs/path'
import { Job } from '@stacksjs/queue'
import { buildConfig, buildDir, failBuild, loadBuild, markStep, reportProgress } from '../Data/BuildProgress'
import { conflatedFile } from '../Data/Conflation'
import { buildLocalityTable, LOCALITY_TABLE_VERSION, localitiesDir, localityReportFile, municipalitySourceOf, streetMunicipalitiesFile } from '../Data/LocalityTable'
import { attachSourceReleases } from '../Data/Orchestration'
import { tigerCacheDir } from '../Data/sources/tiger'
import { downloadTigerLayer } from '../Data/TigerDownload'
import { sha256File } from '../Data/Staging'
import { tigerSourceRelease } from '../Data/TigerRelease'

export interface BuildLocalitiesPayload {
  indexBuildId: number
  country: string
}

/**
 * The locality table of one country (#29, app/Data/LocalityTable.ts),
 * between conflation and clustering. A country with a municipality source
 * gets each street's municipalities, and the source's release is attached to
 * the build; a country without one has nothing to do. A table built from the
 * same conflated addresses is kept on rerun.
 */
export default new Job({
  name: 'BuildLocalitiesJob',
  description: 'Find the municipality of each street of one country',
  queue: 'builds',
  tries: 2,
  backoff: [60],
  timeout: 2 * 60 * 60,

  async handle(payload: BuildLocalitiesPayload) {
    const started = performance.now()
    const build = loadBuild(payload.indexBuildId)
    const country = payload.country.toUpperCase()
    const dir = buildDir(build.release as string)
    const source = municipalitySourceOf(country)

    await markStep(build, country, 'localities', 'running')
    try {
      if (!source) {
        // Nothing to add; a table left from another configuration must not reach clustering.
        rmSync(localitiesDir(dir, country), { recursive: true, force: true })
        await markStep(build, country, 'localities', 'done')
        return
      }
      const vintage = buildConfig().tigerVintage
      const releaseId = await tigerSourceRelease(vintage)
      await attachSourceReleases(build.id as number, [releaseId])

      const reportFile = localityReportFile(dir, country)
      const prior = existsSync(reportFile) && existsSync(streetMunicipalitiesFile(dir, country))
        ? await Bun.file(reportFile).json() as { localityTableVersion?: number, version?: string, conflatedSha256?: string }
        : null
      if (prior?.localityTableVersion === LOCALITY_TABLE_VERSION && prior.version === vintage
        && prior.conflatedSha256 === await sha256File(conflatedFile(dir, country))) {
        await markStep(build, country, 'localities', 'done')
        log.info(`[job] BuildLocalitiesJob ${country}: locality table current, kept`)
        return
      }

      const root = buildConfig().dir
      await reportProgress(build.id as number, 45, `localities ${country}: fetching ${source.name}`)
      const downloads = await downloadTigerLayer({
        vintage,
        layer: source.layer,
        states: [],
        dir: tigerCacheDir(root.startsWith('/') ? root : path.projectPath(root), vintage, source.layer),
      })
      for (const file of downloads.older)
        log.warn(`TIGER ${vintage}: the server refuses state ${file.code}, so its ${file.vintage} file is used`)
      await attachSourceReleases(build.id as number, await Promise.all([...new Set(downloads.older.map(file => file.vintage))].map(tigerSourceRelease)))
      await reportProgress(build.id as number, 48, `localities ${country}: placing streets in municipalities`)
      const report = await buildLocalityTable({ buildDir: dir, country, version: vintage, files: downloads.files })
      await markStep(build, country, 'localities', 'done')
      log.info(`[job] BuildLocalitiesJob ${country}: ${report.named.toLocaleString()} municipalities from ${source.name} ${vintage}; ${report.inArea.toLocaleString()} of ${report.addresses.toLocaleString()} addresses in one, ${report.streetsNamed.toLocaleString()} of ${report.streets.toLocaleString()} streets named in ${((performance.now() - started) / 1000).toFixed(1)} s`)
    }
    catch (error) {
      await markStep(build, country, 'localities', 'failed')
      await failBuild(build, error)
      throw error
    }
  },
})
