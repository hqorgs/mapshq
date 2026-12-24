import { join } from 'node:path'
import process from 'node:process'
import { config } from '@stacksjs/config'
import { schedule } from '@stacksjs/scheduler'
import { backupFailureAlert } from './Ops/alerts'
import { timedTask } from './Ops/taskTiming'

/** The app's own buddy, as the framework runs its scheduled commands. */
const buddy = join(process.cwd(), 'buddy')

/**
 * **Scheduler**
 *
 * Define your scheduled tasks here. Jobs, actions, and shell commands
 * can all be scheduled with a fluent, expressive API.
 *
 * @see https://docs.stacksjs.com/scheduling
 */
export default function (): void {
  // What every serving box runs for itself, a regional replica (#99) included:
  // its own files, engine and host.

  // The IP geolocation database (#157): rebuilt only when IP2Location (1st and
  // 15th) or DB-IP (monthly) has published; otherwise a few HEAD requests.
  schedule.job('RefreshIpDatabaseJob').dailyAt('04:30')

  // Index releases the engine holds but nothing serves, past the rollback grace (#41).
  schedule.job('PruneEngineReleasesJob').hourly()

  // Custom Typesense resident memory signal against the ADR 0001 budget (#96).
  schedule.job('CheckTypesenseMemoryJob').everyFiveMinutes()

  // What the website and the API need against their own systemd limits (#96).
  schedule.job('CheckSiteMemoryJob').everyFiveMinutes()

  // Host memory and the root and data volumes against #96's thresholds.
  schedule.job('CheckHostResourcesJob').everyFiveMinutes()

  // Everything else works on the accounts, billing and data that live on the
  // primary, which a replica reaches over its private link (ADR 0002): run
  // there once, not again from each replica.
  if (String(config.mapshq.replica.role) === 'replica')
    return

  // Usage notices at 80% and 100% of a plan's allowance (#81).
  schedule.job('SendUsageNoticesJob').everyFiveMinutes()

  // Usage past a paid plan's allowance, reported to Stripe by closed day (#79).
  schedule.job('ReportOverageJob').hourly()

  // Subscription rows a missed Stripe webhook left stale, repaired (#78).
  schedule.job('ReconcileSubscriptionsJob').daily()

  // The audit log's retention (#85, config/mapshq.ts privacy.retention.auditLogDays).
  schedule.job('PruneAuditLogJob').daily()

  // Customer webhook delivery retention (#86, config/notification.ts webhooks.retentionDays).
  schedule.job('PruneWebhookDeliveriesJob').daily()

  // Batch geocoding file retention (config/mapshq.ts privacy.retention.batchFilesDays).
  schedule.job('PruneBatchJobsJob').daily()

  // Expired connect codes, and rows left by deleted teams (#112,
  // config/mapshq.ts privacy.retention). Models that declare `gdpr.retention`
  // (abuse signals) are pruned by the framework's own daily run.
  schedule.job('PruneExpiredDataJob').daily()

  // Keys harvesting the index through typeahead, scored per window (#67).
  // Matches config/mapshq.ts abuse.windowMinutes.
  schedule.job('DetectEnumerationJob').everyTenMinutes()

  // Which keys may load tiles, published to the tiles Worker's key store (#159).
  // Key changes also publish at once; this catches expiries and anything missed.
  schedule.job('PublishTileKeysJob').everyFiveMinutes()

  // Which keys the API edge cache may answer for, and the live release, published
  // to the edge Worker's key store (#62). Changes also publish at once; this catches
  // expiries, project pinning and anything missed.
  schedule.job('PublishEdgeKeysJob').everyFiveMinutes()

  // Tile requests per key, read from the tiles Worker's usage dataset (#160).
  // Each run rewrites the hours it reads; the newest few minutes wait for the next.
  schedule.job('CollectTileUsageJob').everyTenMinutes()

  // The scheduled index refresh (#42): a newer Overture release is built, gated
  // and published (or held for approval); stale data raises an alert.
  schedule.job('CheckSourceReleasesJob').dailyAt('05:15')

  // Hourly tile freshness, TileJSON validity and build-status check (#170).
  schedule.job('CheckTileFreshnessJob').hourly()

  // Builder machine runs (#38): terminate what is over, clean up leaks, and
  // record each index build's outcome (and publish it when refresh.publish is auto).
  schedule.job('ReapBuilderJob').everyTenMinutes()

  // Daily cleanup of expired custom regional PMTiles extracts (#171).
  schedule.job('PruneExtractsJob').daily()

  // Daily privacy retention cleanup of inactive geofence subject states (#183).
  schedule.job('PruneGeofenceStateJob').daily()

  // Daily cleanup of expired customer usage/invoice/batch export files (#185).
  schedule.job('PruneExportsJob').daily()

  // SLO evaluation (#111): readiness probe, burn rates, alert mail. Matches
  // config/mapshq.ts slo.windowMinutes; each run records one window.
  schedule.job('EvaluateSloJob').everyFiveMinutes()

  // Monthly SLA attainment and automatic invoice credits (#197), from the
  // month's measured availability. At 01:00 on the 1st, so the month's last
  // windows have been evaluated.
  schedule.job('ComputeSlaJob').cron('0 1 1 * *')

  // Hourly evaluation of customer monthly spend caps and custom usage alerts (#202).
  schedule.job('EvaluateSpendJob').hourly()

  // The comparison pages' quarterly re-verification (#117): mails ops the day the
  // competitor facts fall due, then weekly until lastVerified moves forward.
  schedule.job('RemindCompareReviewJob').dailyAt('09:00')

  // The quarterly capacity and cost review (#98), with the box's live reading:
  // 09:15 on the 1st of January, April, July and October.
  schedule.job('RemindCapacityReviewJob').cron('15 9 1 1,4,7,10 *')

  // Postgres backups (#95, config/database.ts `backups`, docs/runbooks/restore.md).
  // Every dump is encrypted with DB_BACKUP_KEY and copied to the mapshq-backups
  // bucket, whose prefixes expire by rule: daily for 14 days, weekly for 8 weeks.
  // Scheduling them here replaces the framework's own daily backup.
  const daily = `${buddy} db:backup`
  const dailyRun = timedTask('Daily database backup')
  schedule.command(daily).dailyAt('02:30').withoutOverlapping().before(dailyRun.before).onSuccess(dailyRun.onSuccess).onFailure(backupFailureAlert('Daily database backup', daily))
  const weekly = `${buddy} db:backup --destination s3://mapshq-backups/postgres/weekly`
  const weeklyRun = timedTask('Weekly database backup')
  schedule.command(weekly).weekly().at('02:45').withoutOverlapping().before(weeklyRun.before).onSuccess(weeklyRun.onSuccess).onFailure(backupFailureAlert('Weekly database backup', weekly))

  // The newest daily dump in the bucket, restored into a scratch database and
  // its row counts compared with the dump's manifest. The receipt it writes is
  // what /api/health/backup (StatusHQ) reads; a failure alerts at once.
  const restoreTest = `${buddy} db:restore-test --from s3://mapshq-backups/postgres/daily/latest`
  const restoreRun = timedTask('Database restore test')
  schedule.command(restoreTest).dailyAt('03:00').withoutOverlapping().before(restoreRun.before).onSuccess(restoreRun.onSuccess).onFailure(backupFailureAlert('Database restore test', restoreTest))

  // Run a custom action every five minutes
  // schedule.action('CleanupTempFiles').everyFiveMinutes()

  // Run a shell command daily at midnight
  // schedule.command('echo "Daily maintenance complete"').daily()
}

process.on('SIGINT', () => {
  schedule.gracefulShutdown().then(() => process.exit(0))
})
