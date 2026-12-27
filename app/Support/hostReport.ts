/**
 * What the process and its host are short of, for MapsHQ's own keys (#393).
 *
 * On 27 December 2026 the website answered nothing for five minutes and no
 * test could say why: the kernel's figures were on the host alone. An answer
 * with `debug_searches` carries them too, so a test that finds a slow minute
 * reads them in that minute. Absent figures (another system) are null.
 */

import type { SiteMemoryEvaluation } from './siteMemory'
import { existsSync, readFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { evaluateSiteMemory, readSiteMemory } from './siteMemory'
import { evaluateTypesenseMemory, readTypesenseCgroup } from './typesenseMemory'

const HOST_PRESSURE = '/proc/pressure'

/** Percent of the last ten seconds, and of the last five minutes, that something waited for it. */
export interface Pressure { now: number, fiveMinutes: number }

export interface HostReport {
  /** Since when this process runs: a short time is a restart. */
  uptimeSeconds: number
  rssMiB: number
  sites: Array<Pick<SiteMemoryEvaluation, 'site' | 'neededMiB' | 'swappedMiB' | 'limitMiB' | 'stalledPercent'> & { highEvents: number }>
  typesense: { neededMiB: number, limitMiB: number | null, stalledPercent: number } | null
  loadAverage: number[]
  waiting: Record<'cpu' | 'io' | 'memory', Pressure | null>
}

export interface HostReportOptions { slice?: string, typesense?: string, pressure?: string }

/** The `some` line of a pressure file: https://docs.kernel.org/accounting/psi.html */
export function parsePressure(text: string): Pressure | null {
  const [, now, fiveMinutes] = /^some avg10=([\d.]+) avg60=[\d.]+ avg300=([\d.]+)/m.exec(text) ?? []
  return now === undefined ? null : { now: Number(now), fiveMinutes: Number(fiveMinutes) }
}

export function hostReport(options: HostReportOptions = {}): HostReport {
  const { slice, typesense, pressure = HOST_PRESSURE } = options
  const waiting = (name: string): Pressure | null => {
    const file = join(pressure, name)
    try { return existsSync(file) ? parsePressure(readFileSync(file, 'utf8')) : null }
    catch { return null }
  }
  const engine = readTypesenseCgroup(typesense)
  const { anonMiB, limitMiB, stalledPercent } = engine ? evaluateTypesenseMemory(engine) : { anonMiB: 0, limitMiB: null, stalledPercent: 0 }
  return {
    uptimeSeconds: Math.round(process.uptime()),
    rssMiB: Math.round(process.memoryUsage.rss() / 1024 / 1024),
    sites: readSiteMemory(slice).map((reading) => {
      const { site, neededMiB, swappedMiB, limitMiB, stalledPercent } = evaluateSiteMemory(reading)
      return { site, neededMiB, swappedMiB, limitMiB, stalledPercent, highEvents: reading.highEvents }
    }),
    typesense: engine ? { neededMiB: anonMiB, limitMiB, stalledPercent } : null,
    loadAverage: loadavg().map(load => Math.round(load * 10) / 10),
    waiting: { cpu: waiting('cpu'), io: waiting('io'), memory: waiting('memory') },
  }
}
