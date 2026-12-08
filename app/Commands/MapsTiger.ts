// `buddy maps:tiger`: stage the US Census TIGER/Line address ranges (#28) into
// a build and, once the build has conflated US addresses, join them to its
// streets. The county files are kept under <build dir>/sources/tiger/<vintage>
// between builds; the vintage is recorded as a release of the `tiger-us` source.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { path } from '@stacksjs/path'
import { ExitCode } from '@stacksjs/types'
import { buildConfig, buildDir } from '../Data/BuildProgress'
import { conflatedFile } from '../Data/Conflation'
import { downloadTigerCounties, TIGER_SOURCE_SLUG, tigerAddrfeatDir } from '../Data/sources/tiger'
import { CONFLICT_RADIUS_M, joinTigerRanges, rangesFile, stageTigerRanges, tigerReportFile } from '../Data/TigerRanges'
import { INGESTED_STATUSES } from '../Jobs/StageSourceJob'
import DataSource from '../Models/DataSource'
import SourceRelease from '../Models/SourceRelease'

interface Options { release?: string, vintage?: string, states?: string, concurrency?: string, joinOnly?: boolean }

/** The `tiger-us` release of `vintage`, recorded once. Refuses when the source is not cleared for ingest. */
export async function tigerSourceRelease(vintage: string): Promise<number> {
  const source = DataSource.where('slug', TIGER_SOURCE_SLUG).first()
  if (!source)
    throw new Error(`No ${TIGER_SOURCE_SLUG} data source: run the DataSourceSeeder (#20)`)
  if (!(INGESTED_STATUSES as readonly string[]).includes(source.status as string))
    throw new Error(`${TIGER_SOURCE_SLUG} is ${source.status}, not cleared for ingest (database/data/coverage-matrix.json)`)
  const existing = SourceRelease.where('data_source_id', source.id).where('version', vintage).first()
  const release = existing ?? await SourceRelease.create({ dataSourceId: source.id, version: vintage, url: tigerAddrfeatDir(vintage), fetchedAt: new Date().toISOString() })
  return Number(release.id)
}

export default defineCommand((cli) => {
  cli
    .command('maps:tiger', 'Stage the US TIGER/Line address ranges into a build and join them to its streets')
    .option('--release <id>', 'Build release id (default: the pinned Overture release)')
    .option('--vintage <year>', 'TIGER/Line vintage (default: config.mapshq.build.tigerVintage)')
    .option('--states <codes>', 'Comma-separated USPS codes (default: every state and territory)')
    .option('--concurrency <n>', 'County downloads in flight at once', { default: '4' })
    .option('--join-only', 'Join the ranges staged earlier, without downloading or staging again')
    .action(async (options: Options) => {
      try {
        const release = options.release ?? buildConfig().overtureRelease
        const dir = buildDir(release)
        if (!options.joinOnly) {
          const vintage = options.vintage ?? buildConfig().tigerVintage
          const states = (options.states ?? '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean)
          const releaseId = await tigerSourceRelease(vintage)
          const root = buildConfig().dir
          const cache = join(root.startsWith('/') ? root : path.projectPath(root), 'sources', 'tiger', vintage)
          let shown = -1
          const downloads = await downloadTigerCounties({
            vintage,
            states,
            dir: cache,
            concurrency: Math.max(1, Number(options.concurrency) || 4),
            onProgress: (done, total) => {
              const pct = Math.floor((done / total) * 100)
              if (pct !== shown && pct % 10 === 0) log.info(`TIGER ${vintage}: ${done}/${total} county files`)
              shown = pct
            },
          })
          log.info(`TIGER ${vintage}: ${downloads.files.length} county files (${downloads.fetched} fetched now) in ${cache}`)
          const report = await stageTigerRanges({ buildDir: dir, vintage, files: downloads.files })
          log.success(`Staged ${report.staged.toLocaleString()} of ${report.sides.toLocaleString()} numbered sides from ${report.counties} counties (source release ${releaseId})`)
          for (const [reason, n] of Object.entries(report.dropped)) if (n) log.info(`  dropped, ${reason}: ${n.toLocaleString()}`)
        }
        if (!existsSync(conflatedFile(dir, 'US'))) {
          log.warn(`No conflated US addresses in ${dir} yet: rerun with --join-only once the build has conflated the US (#33)`)
        }
        else {
          const joined = (await joinTigerRanges(dir)).join
          if (joined) {
            log.success(`Joined ${joined.joined.toLocaleString()} of ${joined.joinable.toLocaleString()} ranges with a ZIP code (${(joined.joinRate * 100).toFixed(1)}%) into ${rangesFile(dir)}`)
            log.info(`  ${joined.conflicted.toLocaleString()} of ${joined.withPoints.toLocaleString()} ranges with address points put them more than ${CONFLICT_RADIUS_M} m off (${(joined.conflictRate * 100).toFixed(1)}%)`)
          }
        }
        log.info(`Report: ${tigerReportFile(dir)}`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
