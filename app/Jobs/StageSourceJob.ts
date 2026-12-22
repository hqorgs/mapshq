import type { StageReport } from '../Data/Staging'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { B0_TOLERANCE, rowsAgainstB0 } from '../Data/b0'
import { buildDir, enterStatus, failBuild, loadBuild, markStep, reportProgress, sourceCacheDir } from '../Data/BuildProgress'
import { requireMappingForSource } from '../Data/sources'
import { stageCountry } from '../Data/Staging'
import DataSource from '../Models/DataSource'
import SourceRelease from '../Models/SourceRelease'

/** `DataSource.status` values whose rows are staged (docs/legal/data-licences.md). */
export const INGESTED_STATUSES = ['approved', 'conditional'] as const

export interface StageSourcePayload {
  indexBuildId: number
  sourceReleaseId: number
  /** Countries to stage; defaults to the data source's country. */
  countries?: string[]
  /** Read these files instead of the mapping's release path (local copies, tests). */
  input?: string
}

/**
 * Stages one source release into the common staging schema (#21) for each
 * requested country, in the build's working directory. A country already
 * staged from the same version is skipped, so a rerun resumes. One source
 * file can feed several `DataSource` rows (Overture names a dataset per
 * record), so every release of the same version whose slug received rows
 * gets its `rowCount` and `checksum`.
 */
export default new Job({
  name: 'StageSourceJob',
  description: 'Stage one source release into the common staging schema',
  queue: 'builds',
  tries: 2,
  backoff: [60],
  timeout: 4 * 60 * 60,

  async handle(payload: StageSourcePayload) {
    const build = loadBuild(payload.indexBuildId)
    const release = SourceRelease.find(payload.sourceReleaseId)
    if (!release)
      throw new Error(`SourceRelease ${payload.sourceReleaseId} not found`)
    const source = DataSource.find(release.data_source_id as number)
    if (!source)
      throw new Error(`DataSource ${release.data_source_id} not found`)
    if (!(INGESTED_STATUSES as readonly string[]).includes(source.status as string))
      throw new Error(`DataSource ${source.slug} is ${source.status}; only ${INGESTED_STATUSES.join(' and ')} sources are staged`)

    const mapping = requireMappingForSource({ slug: source.slug as string, provider: source.provider as string })
    const sources = DataSource.all()
    const knownSlugs = new Set(sources.map(s => s.slug as string))
    const blockedSlugs = sources.filter(s => !(INGESTED_STATUSES as readonly string[]).includes(s.status as string)).map(s => s.slug as string)
    const countries = payload.countries?.length ? payload.countries.map(c => c.toUpperCase()) : [source.country as string]
    const dir = buildDir(build.release as string)

    await enterStatus(build, 'staging')
    const reports: StageReport[] = []
    let activeCountry: string | undefined
    try {
      for (const [i, country] of countries.entries()) {
        activeCountry = country
        await markStep(build, country, 'staging', 'running')
        const { report, skipped } = await stageCountry({
          buildDir: dir,
          mapping,
          country,
          version: release.version as string,
          input: payload.input,
          sourceDir: sourceCacheDir(mapping.name, release.version as string),
          blockedSlugs,
          knownSlugs,
          onProgress: (percent, message) => reportProgress(build.id as number, (100 * i + percent) / countries.length, `staging ${message}`),
        })
        await markStep(build, country, 'staging', 'done')
        reports.push(report)
        const drops = Object.entries(report.dropped).map(([reason, n]) => `${reason} ${n.toLocaleString()}`).join(', ')
        log.info(`[job] StageSourceJob ${mapping.name} ${country}${skipped ? ' (already staged, skipped)' : ''}: ${report.rowsBefore.toLocaleString()} rows before filtering, ${report.rowsStaged.toLocaleString()} staged; dropped ${drops}`)
        const drift = rowsAgainstB0(report)
        if (drift !== undefined && Math.abs(drift) > B0_TOLERANCE)
          log.warn(`[job] StageSourceJob ${country} read ${(drift * 100).toFixed(1)}% ${drift < 0 ? 'fewer' : 'more'} rows than B0 counted in the same Overture release (docs/benchmarks/b0.md); within ${B0_TOLERANCE * 100}% is expected (#22)`.replace('read -', 'read '))
      }
    }
    catch (error) {
      if (activeCountry)
        await markStep(build, activeCountry, 'staging', 'failed')
      await failBuild(build, error)
      throw error
    }

    // Row counts per slug across the staged countries, recorded on every release of this version.
    const perSlug = new Map<string, { rows: number, checksums: string[] }>()
    for (const report of reports) {
      for (const [slug, rows] of Object.entries(report.sources)) {
        const entry = perSlug.get(slug) ?? { rows: 0, checksums: [] }
        entry.rows += rows
        entry.checksums.push(report.sha256)
        perSlug.set(slug, entry)
      }
    }
    for (const [slug, { rows, checksums }] of perSlug) {
      const ds = sources.find(s => s.slug === slug)
      if (!ds) continue
      const sibling = ds.id === source.id
        ? release
        : SourceRelease.where('data_source_id', ds.id).where('version', release.version).first()
      if (!sibling) continue
      const checksum = checksums.length === 1 ? checksums[0]! : new Bun.CryptoHasher('sha256').update(checksums.sort().join('\n')).digest('hex')
      await sibling.update({ rowCount: rows, checksum, schemaVersion: reports[0]?.schemaVersion ?? null })
    }
    await reportProgress(build.id as number, 100, `staged ${countries.join(', ')}`)
  },
})
