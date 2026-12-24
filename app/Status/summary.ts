/**
 * The status the dashboard's badge shows (#106): StatusHQ's monitors for
 * MapsHQ, read with `STATUSHQ_READ_KEY` and folded into one state. The key
 * reads the whole team's monitors, so only those on MapsHQ's own domain count.
 *
 * - `operational`: every monitor that is checked is up;
 * - `degraded`: some are failing, or answer slowly or only in part;
 * - `outage`: every checked monitor is down outright;
 * - `unknown`: StatusHQ is not connected, did not answer, or checks nothing.
 *
 * One read a minute per process, whatever the traffic: the answer is
 * remembered for `TTL_MS`, a failed read included, so a StatusHQ outage does
 * not turn every dashboard load into a slow request. A reader never throws.
 */

import { config } from '@stacksjs/config'
import { createHqClient } from '@stacksjs/hq'

export type StatusState = 'operational' | 'degraded' | 'outage' | 'unknown'

export interface StatusSummary {
  state: StatusState
  /** The public status page, where incidents are posted. */
  url: string | null
  /** Monitors StatusHQ checks for MapsHQ, and how many of them are not healthy. */
  monitors: number
  down: number
  /** When StatusHQ was read, ISO 8601. */
  checkedAt: string
}

/** How long one reading is shown before StatusHQ is asked again. */
export const TTL_MS = 60_000

/** How long one read may take: the badge is not worth a slow page. */
const TIMEOUT_MS = 2_000

/** The fields of a StatusHQ monitor the summary reads. */
export interface MonitorState {
  status: 'up' | 'down' | 'paused' | 'unknown'
  /** Reported as `down`, but only slow or failing in part: a problem, never an outage. */
  degraded?: boolean
}

/** One state for a set of monitors. Paused and never-checked monitors do not count. */
export function foldMonitors(monitors: readonly MonitorState[]): Pick<StatusSummary, 'state' | 'monitors' | 'down'> {
  const checked = monitors.filter(m => m.status === 'up' || m.status === 'down')
  const failing = checked.filter(m => m.status === 'down')
  const down = failing.length
  const outage = down === checked.length && failing.every(m => !m.degraded)
  const state: StatusState = checked.length === 0 ? 'unknown' : down === 0 ? 'operational' : outage ? 'outage' : 'degraded'
  return { state, monitors: checked.length, down }
}

/** Whether a monitor watches `domain` or a host under it. One without an address does not say, so it does not count. */
export function watchesDomain(monitor: { url: string | null }, domain: string): boolean {
  if (!monitor.url || !URL.canParse(monitor.url))
    return false
  const host = new URL(monitor.url).hostname
  return host === domain || host.endsWith(`.${domain}`)
}

let remembered: { value: StatusSummary, until: number } | null = null
let pending: Promise<StatusSummary> | null = null

/** Forget the remembered reading (tests). */
export function clearStatusSummary(): void {
  remembered = null
  pending = null
}

export interface StatusSummaryOptions {
  fetch?: (input: string, init?: RequestInit) => Promise<Response>
  now?: number
}

/** The current status, from memory when it is fresh. */
export async function statusSummary(options: StatusSummaryOptions = {}): Promise<StatusSummary> {
  const now = options.now ?? Date.now()
  if (remembered && remembered.until > now)
    return remembered.value
  // Concurrent dashboard loads share one read.
  pending ??= read(options, now).then((value) => {
    remembered = { value, until: now + TTL_MS }
    return value
  }).finally(() => {
    pending = null
  })
  return pending
}

async function read(options: StatusSummaryOptions, now: number): Promise<StatusSummary> {
  const url = config.mapshq.statusUrl || null
  const checkedAt = new Date(now).toISOString()
  const statushq = config.services.statushq as { url?: string, readKey?: string } | undefined
  if (!statushq?.url || !statushq.readKey)
    return { state: 'unknown', url, monitors: 0, down: 0, checkedAt }
  const client = createHqClient({ services: { statushq: { url: statushq.url, readKey: statushq.readKey } }, timeoutMs: TIMEOUT_MS, fetch: options.fetch })
  const result = await client.uptime.monitors()
  if (!result.ok)
    return { state: 'unknown', url, monitors: 0, down: 0, checkedAt }
  const own = result.data.filter(monitor => watchesDomain(monitor, config.mapshq.statusDomain))
  return { ...foldMonitors(own), url, checkedAt }
}
