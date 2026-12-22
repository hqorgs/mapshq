import type { BrowserBugHqMonitoringOptions, BugHqMonitoringOptions, MonitoringConfig } from '@stacksjs/types'
import { createDatabaseErrorReporter } from '@stacksjs/database/error-reporter'
import { createBugHqReporter } from '@stacksjs/error-handling/bughq'
import { env, initializeIntegration, REMOTE_TELEMETRY_ENVIRONMENTS } from '@stacksjs/env'
import { FORBIDDEN_FIELDS } from '../app/Support/privacy'
import services from './services'

const bughq = {
  // The key, the origin and the project id live in config/services.ts, with every
  // other HQ service.
  key: services.bughq.key,
  dsn: env.BUGHQ_DSN,
  host: services.bughq.url,
  // BugHQ looks this up as a project id and answers "unknown project" for
  // anything else, so there is no default: a key alone identifies the project.
  project: env.BUGHQ_PROJECT || services.bughq.project,
  // The deployed commit: Stacks reads it from the release's `.stacks-release`
  // into `APP_RELEASE` at boot, so it follows a rollback. `BUGHQ_RELEASE`
  // overrides it.
  release: env.BUGHQ_RELEASE || env.APP_RELEASE || undefined,
  environments: REMOTE_TELEMETRY_ENVIRONMENTS,
} satisfies BugHqMonitoringOptions

/**
 * Uncaught errors and rejections in the browser (#101), from every page the
 * site serves, in production and staging. The key is a browser ingest key of
 * its own: it is public, so the server's `BUGHQ_KEY` is never used here.
 * Unset, no page loads a reporter.
 */
const browser = {
  key: env.BUGHQ_BROWSER_KEY || undefined,
  host: services.bughq.url,
  project: bughq.project,
  release: bughq.release,
  environments: REMOTE_TELEMETRY_ENVIRONMENTS,
  // A suggestion's button is an address and a console line can quote a query
  // (#112): neither clicks nor console output become breadcrumbs.
  autoInstrument: { console: false, dom: false, fetch: true, xhr: true, navigation: true },
  captureConsole: false,
  scrubKeys: FORBIDDEN_FIELDS.map(field => new RegExp(`^${field}$`, 'i')),
  heartbeat: false,
} satisfies BrowserBugHqMonitoringOptions

const bughqInitialization = bughq.key || bughq.dsn
  ? initializeIntegration(bughq, ({ environment }) => createBugHqReporter({ ...bughq, environment }))
  : null

const remoteReporter = bughqInitialization?.initialized
  ? bughqInitialization.value
  : null

/**
 * **Monitoring Configuration**
 *
 * Controls the monitoring feature bundle (Error model + error-tracking
 * views and actions). Flip `enabled` to `false` to leave the bundle inert
 * at boot. Manage via `./buddy monitoring:install` /
 * `./buddy monitoring:uninstall` rather than editing this file by hand.
 * Set `BUGHQ_KEY` or `BUGHQ_DSN` to report production and staging errors.
 * Local, test and CI processes do not construct the reporter.
 */
export default {
  enabled: true,
  bughq,
  browser: { bughq: browser },
  reporters: [createDatabaseErrorReporter(), ...(remoteReporter ? [remoteReporter] : [])],
} satisfies MonitoringConfig
