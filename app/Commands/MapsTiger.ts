// `buddy maps:tiger`: stage the US Census TIGER/Line address ranges (#28) into
// a build and, once the build has clustered US addresses, join them to its
// streets. A build does this itself (BuildRangesJob); this runs it alone. The county files are kept under <build dir>/sources/tiger/<vintage>/addrfeat
// between builds; the vintage is recorded as a release of the `tiger-us` source.
import { existsSync } from 'node:fs'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { path } from '@stacksjs/path'
import { ExitCode } from '@stacksjs/types'
import { buildConfig, buildDir } from '../Data/BuildProgress'
import { tier2InputFile } from '../Data/Clustering'
import { tigerCacheDir } from '../Data/sources/tiger'
import { downloadTigerLayer } from '../Data/TigerDownload'
import { tigerSourceRelease } from '../Data/TigerRelease'
import { CONFLICT_RADIUS_M, joinTigerRanges, rangesFile, stageTigerRanges, tigerReportFile } from '../Data/TigerRanges'

interface Options { release?: string, vintage?: string, states?: string, concurrency?: string, joinOnly?: boolean }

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
          const cache = tigerCacheDir(root.startsWith('/') ? root : path.projectPath(root), vintage, 'ADDRFEAT')
          let shown = -1
          const downloads = await downloadTigerLayer({
            vintage,
            layer: 'ADDRFEAT',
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
          for (const file of downloads.older)
            log.warn(`TIGER ${vintage}: the server refuses county ${file.code}, so its ${file.vintage} file is used`)
          const report = await stageTigerRanges({ buildDir: dir, vintage, states, files: downloads.files.map(file => ({ county: file.code, path: file.path })) })
          log.success(`Staged ${report.staged.toLocaleString()} of ${report.sides.toLocaleString()} numbered sides from ${report.counties} counties (source release ${releaseId})`)
          for (const [reason, n] of Object.entries(report.dropped)) if (n) log.info(`  dropped, ${reason}: ${n.toLocaleString()}`)
        }
        if (!existsSync(tier2InputFile(dir, 'US'))) {
          log.warn(`No clustered US addresses in ${dir} yet: rerun with --join-only once the build has clustered the US (#34)`)
        }
        else {
          const joined = (await joinTigerRanges(dir)).join
          if (joined) {
            log.success(`Joined ${joined.joined.toLocaleString()} of ${joined.joinable.toLocaleString()} ranges with a ZIP code (${(joined.joinRate * 100).toFixed(1)}%) into ${rangesFile(dir)}`)
            log.info(`  ${joined.conflicted.toLocaleString()} of ${joined.withPoints.toLocaleString()} ranges with address points put them more than ${CONFLICT_RADIUS_M} m off (${(joined.conflictRate * 100).toFixed(1)}%)`)
            log.info(`  ${joined.served.toLocaleString()} ranges fill numbers the address points leave open, for the address store`)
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
