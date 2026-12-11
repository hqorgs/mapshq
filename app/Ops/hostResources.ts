/**
 * Memory and disk on the host MapsHQ runs on (#96). The host is the shared
 * HQ box, whose own metrics belong to its owner, so MapsHQ watches what it
 * depends on itself: memory above 90%, and the root and data volumes above
 * 80%. An alert is raised when a resource crosses its threshold and again
 * when it recovers, never every five minutes in between.
 */

import type { InfrastructureAlert } from '../Notifications/InfrastructureAlert'
import { existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { raiseAlert } from './alerts'

export interface HostThresholds {
  memoryPercent: number
  /** Mount point to percent used. */
  disks: Record<string, number>
}

/** The thresholds #96 sets; `/data` holds Postgres, Typesense and the Tier 2 files. */
export const HOST_THRESHOLDS: HostThresholds = { memoryPercent: 90, disks: { '/': 80, '/data': 80 } }

export interface HostReading {
  /** `memory`, or a mount point. */
  resource: string
  percent: number
  threshold: number
  detail: string
}

/** Used memory as the kernel counts it: total less what is available without swapping. */
export function memoryReading(meminfo: string, threshold: number): HostReading | null {
  const field = (name: string): number | null => {
    const match = new RegExp(`^${name}:\\s+(\\d+) kB`, 'm').exec(meminfo)
    return match ? Number(match[1]) * 1024 : null
  }
  const total = field('MemTotal')
  const available = field('MemAvailable')
  if (!total || available === null) return null
  const percent = Math.round((1 - available / total) * 1000) / 10
  return { resource: 'memory', percent, threshold, detail: `${gib(total - available)} of ${gib(total)} used, ${gib(available)} available` }
}

export function diskReading(mount: string, stats: { blocks: number, bfree: number, bavail: number, bsize: number }, threshold: number): HostReading {
  // As df counts it: what is used against what an unprivileged writer could use.
  const used = (stats.blocks - stats.bfree) * stats.bsize
  const usable = used + stats.bavail * stats.bsize
  const percent = usable > 0 ? Math.round(used / usable * 1000) / 10 : 0
  return { resource: mount, percent, threshold, detail: `${gib(used)} of ${gib(usable)} used, ${gib(stats.bavail * stats.bsize)} free` }
}

function gib(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GiB`
}

/** Read this host, skipping what it does not have (a laptop has no /proc, a box may have no /data). */
export function readHost(thresholds: HostThresholds = HOST_THRESHOLDS): HostReading[] {
  const readings: HostReading[] = []
  if (existsSync('/proc/meminfo')) {
    const memory = memoryReading(readFileSync('/proc/meminfo', 'utf8'), thresholds.memoryPercent)
    if (memory) readings.push(memory)
  }
  for (const [mount, threshold] of Object.entries(thresholds.disks)) {
    if (!existsSync(mount)) continue
    readings.push(diskReading(mount, statfsSync(mount), threshold))
  }
  return readings
}

/** Which resources were over their threshold at the last check. */
export type HostAlertState = Record<string, boolean>

/**
 * The alerts a new set of readings raises against the last state: a resource
 * crossing its threshold, and one coming back under it.
 */
export function hostAlerts(readings: HostReading[], previous: HostAlertState): { alerts: InfrastructureAlert[], state: HostAlertState } {
  const state: HostAlertState = {}
  const alerts: InfrastructureAlert[] = []
  for (const reading of readings) {
    const over = reading.percent >= reading.threshold
    state[reading.resource] = over
    if (over === Boolean(previous[reading.resource])) continue
    const what = reading.resource === 'memory' ? 'Host memory' : `Disk ${reading.resource}`
    alerts.push({
      source: 'host',
      state: over ? 'alarm' : 'ok',
      name: `host-${reading.resource === 'memory' ? 'memory' : `disk${reading.resource === '/' ? '-root' : reading.resource.replace(/\//g, '-')}`}`,
      title: over ? `${what} at ${reading.percent}% (threshold ${reading.threshold}%)` : `${what} back under ${reading.threshold}% (${reading.percent}%)`,
      detail: [`${what} on the MapsHQ host: ${reading.detail}.`],
      runbook: reading.resource === 'memory' ? 'alerts.md#host-memory' : reading.resource === '/' ? 'alerts.md#root-disk' : 'alerts.md#data-disk',
      data: { resource: reading.resource, percent: reading.percent, threshold: reading.threshold },
    })
  }
  return { alerts, state }
}

export function hostStatePath(): string {
  return 'storage/framework/runtime/host-resources.json'
}

/** The scheduled check: read, compare with the last run, raise what changed. */
export async function checkHostResources(options: { thresholds?: HostThresholds, statePath?: string, raise?: typeof raiseAlert, readings?: HostReading[] } = {}): Promise<{ readings: HostReading[], raised: InfrastructureAlert[] }> {
  const path = options.statePath ?? hostStatePath()
  let previous: HostAlertState = {}
  try { previous = JSON.parse(readFileSync(path, 'utf8')) as HostAlertState }
  catch {}
  const readings = options.readings ?? readHost(options.thresholds)
  const { alerts, state } = hostAlerts(readings, previous)
  for (const alert of alerts) await (options.raise ?? raiseAlert)(alert)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(state)}\n`)
  return { readings, raised: alerts }
}
