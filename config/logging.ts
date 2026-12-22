import type { LogHqLoggingOptions, LoggingConfig } from '@stacksjs/types'
import { env, initializeIntegration, REMOTE_TELEMETRY_ENVIRONMENTS } from '@stacksjs/env'
import { createLogHqTransport } from '@stacksjs/logging/loghq'
import { storagePath } from '@stacksjs/path'
import { FORBIDDEN_FIELDS } from '../app/Support/privacy'
import mapshq from './mapshq'
import services from './services'

const loghq = {
  // The key and the origin live in config/services.ts, with every other HQ service.
  key: services.loghq.key,
  baseUrl: services.loghq.url,
  project: env.LOGHQ_PROJECT || env.APP_NAME,
  // Every MapsHQ line is on one channel (#102): `channel:mapshq` in LogHQ.
  channel: 'mapshq',
  level: 'info',
  environments: REMOTE_TELEMETRY_ENVIRONMENTS,
} satisfies LogHqLoggingOptions

const loghqInitialization = loghq.key
  ? initializeIntegration(loghq, ({ environment }) => createLogHqTransport({ ...loghq, environment }))
  : null

const remoteTransport = loghqInitialization?.initialized
  ? loghqInitialization.value
  : null

/**
 * **Logging Configuration**
 *
 * This configuration defines all of your logging options. Because Stacks is fully-typed, you
 * may hover any of the options below and the definitions will be provided. In case you
 * have any questions, feel free to reach out via Discord or GitHub Discussions.
 */
export const loggingConfig = {
  /**
   * **Log File Path**
   *
   * The path to the log file. This will be used to write logs to a file. If you do not want to
   * write logs to a file, you may set this to `null`.
   *
   * @default 'storage/logs/stacks.log'
   */
  logsPath: storagePath('logs/stacks.log'),

  /**
   * **Deployments Path**
   *
   * The path to the deployments folder. This will be used to write deployment logs to a file.
   * If you do not want to write deployment logs to a file, you may set this to `null`.
   *
   * @default 'storage/logs/deployments.log'
   */
  deploymentsPath: storagePath('logs/deployments.log'),

  /**
   * **Retention**
   *
   * Daily log files (`stacks-YYYY-MM-DD.log`) older than this many days are
   * deleted. They carry the request log lines (#102), so this is the request
   * log retention the privacy policy states (#112, config/mapshq.ts
   * `privacy.retention.requestLogsDays`). `LOG_RETENTION_DAYS` overrides it.
   */
  retentionDays: mapshq.privacy.retention.requestLogsDays,

  /**
   * **LogHQ**
   *
   * Set `LOGHQ_KEY` to ship logs from production and staging. Local, test and
   * CI processes do not construct the transport. `LOGHQ_BASE_URL` is only for
   * a self-hosted instance; `LOGHQ_PROJECT` adds a searchable project label.
   */
  loghq,

  /**
   * **Transports**
   *
   * Extra destinations for every log record, on top of the console and the log
   * file. Each one receives the record before formatting, so `args` still holds
   * the real `Error` and the real context object.
   *
   * `log()` must return immediately. A transport doing network I/O should
   * buffer there and deliver on its own timer, then drain in `flush()`, which
   * the framework calls on `beforeExit`.
   *
   * @example
   * transports: [
   *   {
   *     name: 'my-log-service',
   *     level: 'info',
   *     log: record => buffer.push(record),
   *     flush: () => deliver(buffer.splice(0)),
   *   },
   * ],
   *
   * @default []
   */
  transports: remoteTransport ? [remoteTransport] : [],

  /**
   * **Error Lines**
   *
   * `log.error(...)` carrying an `Error` also goes to the error reporters in
   * config/monitoring.ts (#100), scrubbed as `report()` scrubs. An error both
   * reported and logged is one event.
   */
  reportErrors: true,

  /**
   * **Scrubbing**
   *
   * Keys redacted from every log line's context and every error report, on
   * top of the framework's own (passwords, tokens, keys, cookies). MapsHQ adds
   * the fields that would carry a raw query, an untruncated address or an IP
   * (#100, #112): `FORBIDDEN_FIELDS`, which the tests also assert against.
   *
   * Each is matched as the whole key, in any case: a string pattern matches
   * anywhere in a key, so `q` would also redact `request_id` and `ip`
   * `description`.
   */
  scrub: {
    keys: FORBIDDEN_FIELDS.map(field => new RegExp(`^${field}$`, 'i')),
  },
} satisfies LoggingConfig

export default loggingConfig
