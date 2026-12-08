import type { IpRangeRecord } from '../Search/Lookup/IpLookup'
import { config } from '@stacksjs/config'
import { Job } from '@stacksjs/queue'
import { log } from '@stacksjs/logging'
import { existsSync } from 'node:fs'
import { buildIpDatabase, DEFAULT_IP_DATASET, parseDbIpCsvLine, reloadIpLookup } from '../Search/Lookup/IpLookup'

export interface RefreshIpDatabasePayload {
  /** Override URL or local CSV/CSV.GZ path; defaults to `config.mapshq.ip.sourceUrl`. */
  sourceUrl?: string
  /** Target SQLite file path; defaults to `config.mapshq.ip.path`. */
  outFile?: string
  /** Release version tag (e.g. `2026-12`); defaults to `YYYY-MM`. */
  version?: string
}

async function readCsvText(source: string): Promise<string> {
  let bytes: Uint8Array<ArrayBuffer>
  if (/^https?:\/\//i.test(source)) {
    const res = await fetch(source)
    if (!res.ok)
      throw new Error(`IP database download failed (${res.status}) from ${source}`)
    bytes = new Uint8Array(await res.arrayBuffer())
  }
  else {
    if (!existsSync(source))
      throw new Error(`IP database source file not found: ${source}`)
    bytes = new Uint8Array(await Bun.file(source).arrayBuffer())
  }
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1F && bytes[1] === 0x8B
  const plain = isGzip ? Bun.gunzipSync(bytes) : bytes
  return new TextDecoder().decode(plain)
}

function* iterDbIpCsv(text: string): Generator<IpRangeRecord> {
  let start = 0
  while (start < text.length) {
    let end = text.indexOf('\n', start)
    if (end === -1) end = text.length
    const rec = parseDbIpCsvLine(text.slice(start, end))
    if (rec) yield rec
    start = end + 1
  }
}

/**
 * Refresh the IP geolocation SQLite range artifact (#157, ADR 0010).
 *
 * Downloads the monthly DB-IP IP to City Lite CSV (CC BY 4.0), builds a new
 * verified `ip.sqlite` in a temp file, and atomically swaps it in. Any
 * download, parse, or integrity failure leaves the previous file untouched.
 */
export async function refreshIpDatabase(payload: RefreshIpDatabasePayload = {}): Promise<{ refreshed: boolean, v4Ranges: number, v6Ranges: number, version: string, file: string }> {
  const ipCfg = config.mapshq.ip
  const outFile = payload.outFile ?? ipCfg.path
  const version = payload.version ?? new Date().toISOString().slice(0, 7)
  const sourceUrl = payload.sourceUrl ?? ipCfg.sourceUrl.replace('{version}', version)
  if (!sourceUrl)
    throw new Error('No IP database sourceUrl configured (config.mapshq.ip.sourceUrl)')

  const text = await readCsvText(sourceUrl)
  const built = buildIpDatabase(outFile, iterDbIpCsv(text), {
    version,
    source: ipCfg.sourceSlug ?? DEFAULT_IP_DATASET.source,
    attribution: ipCfg.attribution ?? DEFAULT_IP_DATASET.attribution,
    licence: DEFAULT_IP_DATASET.licence,
  })
  reloadIpLookup()
  log.info(`[ip] refreshed ${built.file} (${built.version}): ${built.v4Ranges} IPv4 + ${built.v6Ranges} IPv6 ranges`)
  return { refreshed: true, ...built }
}

export default new Job({
  name: 'RefreshIpDatabaseJob',
  description: 'Download and atomically swap the monthly IP geolocation range database (#157)',
  queue: 'default',
  tries: 2,
  backoff: 300,
  async handle(payload: RefreshIpDatabasePayload = {}) {
    return await refreshIpDatabase(payload)
  },
})
