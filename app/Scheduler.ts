import process from 'node:process'
import { schedule } from '@stacksjs/scheduler'

/**
 * **Scheduler**
 *
 * Define your scheduled tasks here. Jobs, actions, and shell commands
 * can all be scheduled with a fluent, expressive API.
 *
 * @see https://docs.stacksjs.com/scheduling
 */
export default function (): void {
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

  // The IP geolocation database (#157): rebuilt only when IP2Location (1st and
  // 15th) or DB-IP (monthly) has published; otherwise a few HEAD requests.
  schedule.job('RefreshIpDatabaseJob').dailyAt('04:30')

  // The scheduled index refresh (#42): a newer Overture release is built, gated
  // and published (or held for approval); stale data raises an alert.
  schedule.job('CheckSourceReleasesJob').dailyAt('05:15')

  // Hourly tile freshness, TileJSON validity and build-status check (#170).
  schedule.job('CheckTileFreshnessJob').hourly()

  // Index releases the engine holds but nothing serves, past the rollback grace (#41).
  schedule.job('PruneEngineReleasesJob').hourly()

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

  // Daily throwaway-database restore check of the latest backup dump (#95).
  schedule.job('VerifyBackupJob').dailyAt('06:00')

  // Custom Typesense resident memory signal against the ADR 0001 budget (#96).
  schedule.job('CheckTypesenseMemoryJob').everyFiveMinutes()

  // Run a custom action every five minutes
  // schedule.action('CleanupTempFiles').everyFiveMinutes()

  // Run a shell command daily at midnight
  // schedule.command('echo "Daily maintenance complete"').daily()
}

process.on('SIGINT', () => {
  schedule.gracefulShutdown().then(() => process.exit(0))
})
