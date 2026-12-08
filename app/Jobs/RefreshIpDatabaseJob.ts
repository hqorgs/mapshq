import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { config } from '@stacksjs/config'
import type { IpRefreshResult } from '../Data/Ip/refresh'
import { refreshIpDatabase } from '../Data/Ip/refresh'
import { ipDir } from '../Search/Lookup/IpLookup'

export interface RefreshIpDatabasePayload {
  /** Rebuild even when no source has a new release. */
  force?: boolean
  /** Build from the files already in `<ip dir>/sources/` instead of downloading. */
  offline?: boolean
  /** Use this directory instead of `config.mapshq.ip.dir`. */
  dir?: string
}

/**
 * Keeps the IP database behind `GET /v1/ip` current (#157, ADR 0010).
 *
 * Asks IP2Location and DB-IP whether they have published a new release
 * without downloading anything; when one has, downloads all six files,
 * verifies them, builds `ip-<release>.sqlite`, checks it (row minimums, a
 * shrink of at most 20%, canary addresses) and only then moves the pointer
 * the API reads (`current.json`), which it picks up within 30 seconds. Any
 * failure leaves the database in service untouched; the job fails so the
 * queue retries it, and tomorrow's run tries again.
 */
export default new Job({
  name: 'RefreshIpDatabaseJob',
  description: 'Refresh the IP geolocation database from IP2Location LITE and DB-IP Lite',
  queue: 'default',
  tries: 2,
  backoff: [900],
  timeout: 30 * 60,

  async handle(payload: RefreshIpDatabasePayload = {}): Promise<IpRefreshResult> {
    const result = await refreshIpDatabase({
      dir: payload.dir ?? ipDir(),
      ip2locationToken: String(config.mapshq.ip.ip2locationToken ?? ''),
      ...(payload.force ? { force: true } : {}),
      ...(payload.offline ? { offline: true } : {}),
      log: message => log.info(`[ip] ${message}`),
    })
    if (result.status === 'skipped') {
      log.info(`[job] RefreshIpDatabaseJob: ${result.release} kept (${result.reason})`)
      return result
    }
    const { report } = result
    log.info(`[job] RefreshIpDatabaseJob: ${report.release} in service, ${(report.bytes / 1e6).toFixed(0)} MB, ${report.stats.location4.rows.toLocaleString()} IPv4 and ${report.stats.location6.rows.toLocaleString()} IPv6 location ranges, built in ${report.seconds.toFixed(0)} s`)
    return result
  },
})
