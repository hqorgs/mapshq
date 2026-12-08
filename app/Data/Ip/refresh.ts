/**
 * Keeping the IP database current (#157): download the datasets, check them,
 * build a new database, check that, and only then put it in service.
 *
 * 1. Each file is downloaded into `ip.dir/sources/`. IP2Location files are
 *    checked against the MD5 published beside them (public folder), and
 *    every CSV inside a zip against its CRC-32 as it is read; DB-IP's gzip
 *    carries its own CRC-32, which decompression checks.
 * 2. Before that, each source is compared with what the database in service
 *    was built from, without downloading it (DB-IP's release month,
 *    IP2Location's published MD5 or release calendar). When nothing changed,
 *    nothing is downloaded or rebuilt (`skipped`), unless `force`.
 * 3. The database is built beside the one in service and checked: each
 *    table must hold a sensible number of rows, no table may shrink by more
 *    than `maxShrink` against the one in service, and known addresses must
 *    still resolve (`IP_CANARIES`).
 * 4. Only then does `current.json` move to it, by writing a new pointer and
 *    renaming it over the old one. Databases older than the previous one are
 *    deleted, and the downloads with them.
 *
 * Any failure leaves the database in service, and its pointer, untouched.
 */

import type { IpBuildInput, IpBuildReport, IpSourceInfo, LayerStats } from './build'
import type { IpDownload } from './datasets'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { findZipEntry, zipEntryStream } from '../ZipEntry'
import { buildIpDatabase } from './build'
import { dbipMonth, ipDownloads, LOCATION_SOURCES, NETWORK_SOURCES } from './datasets'
import { readDb11, readDbipAsn, readDbipCity, readIp2locationAsn, streamLines } from './readers'
import { IP_POINTER_FILE, IpLookup, readIpPointer } from '../../Search/Lookup/IpLookup'
import { parseIp } from '../../Support/ipAddress'

export interface IpRefreshOptions {
  /** Where databases, downloads and the pointer live. */
  dir: string
  /** An IP2Location account download token; without one the public LITE folder is used. */
  ip2locationToken?: string
  /** Rebuild even when every source is unchanged. */
  force?: boolean
  /** Use files already in `dir/sources/` instead of downloading (an offline build, tests). */
  offline?: boolean
  /** The largest share a table may shrink by against the database in service. */
  maxShrink?: number
  /** Rows each table must hold at least. */
  minRows?: Partial<Record<keyof IpBuildReport['stats'], number>>
  /** Addresses that must resolve to their country before a database goes into service; default `IP_CANARIES`. */
  canaries?: ReadonlyArray<{ address: string, country: string }>
  fetch?: typeof fetch
  now?: Date
  log?: (message: string) => void
}

export type IpRefreshResult =
  | { status: 'built', report: IpBuildReport, previous: string | null }
  | { status: 'skipped', release: string, reason: string }

/**
 * Addresses whose country is stable and well known, looked up in every new
 * database before it goes into service: Google Public DNS over both families,
 * and the regional registries' own unicast networks (anycast addresses such
 * as the root servers resolve to wherever a source last saw them).
 */
export const IP_CANARIES: ReadonlyArray<{ address: string, country: string }> = [
  { address: '8.8.8.8', country: 'US' },
  { address: '2001:4860:4860::8888', country: 'US' },
  { address: '193.0.6.139', country: 'NL' }, // www.ripe.net, RIPE NCC, Amsterdam
  { address: '203.119.101.61', country: 'AU' }, // APNIC, Brisbane
]

/** The minimum rows per table for the production datasets; well under what they hold. */
export const DEFAULT_MIN_ROWS: Record<keyof IpBuildReport['stats'], number> = {
  location4: 1_000_000,
  location6: 500_000,
  network4: 100_000,
  network6: 50_000,
}

export class IpRefreshError extends Error {
  override readonly name = 'IpRefreshError'
}

async function md5File(file: string): Promise<string> {
  const hash = createHash('md5')
  for await (const chunk of Bun.file(file).stream())
    hash.update(chunk)
  return hash.digest('hex')
}

/** The release a downloaded file is: the CSV entry's date inside a zip, the month in DB-IP's file name. */
function versionOf(download: IpDownload, file: string, month: string): string {
  if (download.format === 'zip') {
    const entry = findZipEntry(file, /\.CSV$/i)
    if (!entry)
      throw new IpRefreshError(`${download.key}: ${file} holds no CSV`)
    return entry.modified
  }
  return month
}

async function download(item: IpDownload, file: string, options: IpRefreshOptions): Promise<string[]> {
  const doFetch = options.fetch ?? fetch
  const checks: string[] = []
  const response = await doFetch(item.url, { redirect: 'follow' })
  if (!response.ok)
    throw new IpRefreshError(`${item.key}: download answered ${response.status}`)
  const type = response.headers.get('content-type') ?? ''
  if (type.includes('text/html'))
    throw new IpRefreshError(`${item.key}: the download answered a web page, not the file (a bad token, or a quota reached)`)
  const partial = `${file}.part`
  await Bun.write(partial, response)
  if (item.md5Url) {
    const published = await doFetch(item.md5Url)
    if (!published.ok)
      throw new IpRefreshError(`${item.key}: its MD5 answered ${published.status}`)
    const expected = (await published.text()).trim().split(/\s+/)[0]?.toLowerCase()
    const actual = await md5File(partial)
    if (!expected || expected !== actual) {
      rmSync(partial, { force: true })
      throw new IpRefreshError(`${item.key}: MD5 ${actual} does not match the published ${expected ?? '(empty)'}`)
    }
    checks.push(`md5:${actual}`)
  }
  renameSync(partial, file)
  return checks
}

/** The lines of a downloaded file's CSV: the `.CSV` entry of a zip (CRC-checked), or a gzip. */
function csvLines(item: IpDownload, file: string): AsyncIterable<string> {
  if (item.format === 'zip') {
    const entry = findZipEntry(file, /\.CSV$/i)
    if (!entry)
      throw new IpRefreshError(`${item.key}: ${file} holds no CSV`)
    return streamLines(zipEntryStream(file, entry))
  }
  return streamLines(Bun.file(file).stream().pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>))
}

/** Why a new database must not go into service, or null when it may. */
export function checkBuild(report: IpBuildReport, previous: Record<string, LayerStats> | null, options: Pick<IpRefreshOptions, 'maxShrink' | 'minRows' | 'canaries'>): string | null {
  const minRows = { ...DEFAULT_MIN_ROWS, ...options.minRows }
  const maxShrink = options.maxShrink ?? 0.2
  for (const [table, stats] of Object.entries(report.stats) as Array<[keyof IpBuildReport['stats'], LayerStats]>) {
    if (stats.rows < minRows[table])
      return `${table} has ${stats.rows} rows, fewer than the ${minRows[table]} expected`
    const before = previous?.[table]?.rows
    if (before && stats.rows < before * (1 - maxShrink))
      return `${table} shrank from ${before} to ${stats.rows} rows, more than ${Math.round(maxShrink * 100)}%`
  }
  const lookup = IpLookup.open(report.file)
  try {
    for (const canary of options.canaries ?? IP_CANARIES) {
      const country = lookup.lookup(parseIp(canary.address)!).location?.country
      if (country !== canary.country)
        return `${canary.address} resolves to ${country ?? 'nothing'}, not ${canary.country}`
    }
  }
  finally {
    lookup.close()
  }
  return null
}

/** Delete databases other than the one in service and the one before it, and their downloads' leftovers. */
function prune(dir: string, keep: Set<string>): void {
  for (const name of readdirSync(dir)) {
    if (/^ip-.+\.sqlite(?:\.part)?$/.test(name) && !keep.has(name))
      rmSync(join(dir, name), { force: true })
  }
}

/** The DB-IP month to read: this month's once DB-IP has published it, else the one before. */
async function currentDbipMonth(now: Date, options: IpRefreshOptions): Promise<string> {
  const thisMonth = dbipMonth(now)
  if (options.offline)
    return thisMonth
  const probe = ipDownloads({ month: thisMonth }).find(d => d.key === 'dbip-city')!
  const response = await (options.fetch ?? fetch)(probe.url, { method: 'HEAD', redirect: 'follow' })
  if (response.ok)
    return thisMonth
  if (response.status !== 404)
    throw new IpRefreshError(`dbip-city: checking for the ${thisMonth} release answered ${response.status}`)
  return dbipMonth(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)))
}

/** The 1st or the 15th, whichever came last on or before `now`: IP2Location's release days. */
export function latestIp2locationRelease(now: Date): string {
  const day = now.getUTCDate() >= 15 ? 15 : 1
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/**
 * The downloads whose source changed since the database in service was built,
 * learned without downloading them: DB-IP by its release month, IP2Location by
 * the MD5 it publishes beside each file or, with an account token (no MD5
 * there), by its release calendar. An archive's date may be the day before
 * the release, so a version within two days of the release day counts.
 */
async function changedDownloads(items: readonly IpDownload[], inService: readonly IpSourceInfo[], month: string, options: IpRefreshOptions, now: Date): Promise<IpDownload[]> {
  const byDataset = new Map(inService.map(s => [s.dataset, s]))
  const changed: IpDownload[] = []
  for (const item of items) {
    const before = byDataset.get(item.dataset)
    if (!before) {
      changed.push(item)
      continue
    }
    if (item.format === 'gzip') {
      if (before.version !== month)
        changed.push(item)
      continue
    }
    if (item.md5Url) {
      const response = await (options.fetch ?? fetch)(item.md5Url)
      if (!response.ok)
        throw new IpRefreshError(`${item.key}: its MD5 answered ${response.status}`)
      const published = (await response.text()).trim().split(/\s+/)[0]?.toLowerCase()
      const recorded = inService.filter(s => s.dataset === item.dataset).flatMap(s => s.checks).filter(c => c.startsWith('md5:')).map(c => c.slice(4))
      if (!published || !recorded.includes(published))
        changed.push(item)
      continue
    }
    const release = Date.parse(`${latestIp2locationRelease(now)}T00:00:00Z`)
    if (Date.parse(`${before.version}T00:00:00Z`) < release - 2 * 86_400_000)
      changed.push(item)
  }
  return changed
}

export async function refreshIpDatabase(options: IpRefreshOptions): Promise<IpRefreshResult> {
  const log = options.log ?? (() => {})
  const now = options.now ?? new Date()
  const sourcesDir = join(options.dir, 'sources')
  mkdirSync(sourcesDir, { recursive: true })

  const month = await currentDbipMonth(now, options)
  const items = ipDownloads({ ...(options.ip2locationToken ? { ip2locationToken: options.ip2locationToken } : {}), month })

  const pointer = readIpPointer(options.dir)
  let inService: { release: string, sources: IpSourceInfo[], stats: Record<string, LayerStats> } | null = null
  if (pointer && existsSync(join(options.dir, pointer.file))) {
    try {
      const open = IpLookup.open(join(options.dir, pointer.file))
      inService = { release: open.info.release, sources: open.info.sources, stats: open.info.stats }
      open.close()
    }
    catch (error) {
      // A damaged file in service is replaced, not a reason to stop refreshing.
      log(`the database in service (${pointer.file}) cannot be opened, so a new one is built: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  if (inService && !options.force && !options.offline) {
    const changed = await changedDownloads(items, inService.sources, month, options, now)
    if (!changed.length)
      return { status: 'skipped', release: inService.release, reason: `no source has changed since ${inService.release}` }
    log(`changed since ${inService.release}: ${changed.map(c => c.key).join(', ')}`)
  }

  try {
    const files = new Map<IpDownload['key'], { item: IpDownload, file: string, checks: string[] }>()
    for (const item of items) {
      const file = join(sourcesDir, `${item.key}.${item.format === 'zip' ? 'zip' : 'csv.gz'}`)
      let checks: string[] = []
      if (!options.offline) {
        log(`downloading ${item.key}`)
        checks = await download(item, file, options)
      }
      else if (!existsSync(file)) {
        throw new IpRefreshError(`${item.key}: ${file} is missing (an offline build reads files already downloaded)`)
      }
      else if (existsSync(`${file}.md5`)) {
        // An offline build checks a published MD5 kept beside the file, as a download does.
        const expected = (await Bun.file(`${file}.md5`).text()).trim().split(/\s+/)[0]?.toLowerCase()
        const actual = await md5File(file)
        if (expected !== actual)
          throw new IpRefreshError(`${item.key}: MD5 ${actual} does not match ${file}.md5 (${expected ?? 'empty'})`)
        checks = [`md5:${actual}`]
      }
      files.set(item.key, { item, file, checks })
    }

    const sources: IpSourceInfo[] = [...files.values()].map(({ item, file, checks }) => ({
      dataset: item.dataset,
      version: versionOf(item, file, month),
      url: item.url.replace(/token=[^&]+/, 'token=REDACTED'),
      bytes: statSync(file).size,
      checks: item.format === 'zip' ? [...checks, 'crc32'] : [...checks, 'gzip-crc32'],
    }))
    const release = [...new Set(sources.map(s => s.version.replaceAll('-', '')))].sort().join('-')
    if (inService?.release === release && !options.force)
      return { status: 'skipped', release, reason: `every source is the release ${release} already in service` }

    const get = (key: IpDownload['key']) => files.get(key)!
    const lines = (key: IpDownload['key']) => csvLines(get(key).item, get(key).file)
    const input: IpBuildInput = {
      location: {
        4: () => ({ lead: readDb11(lines('db11-v4'), 4), fill: readDbipCity(lines('dbip-city'), 4) }),
        6: () => ({ lead: readDb11(lines('db11-v6'), 6), fill: readDbipCity(lines('dbip-city'), 6) }),
      },
      network: {
        4: () => ({ lead: readIp2locationAsn(lines('asn-v4'), 4), fill: readDbipAsn(lines('dbip-asn'), 4) }),
        6: () => ({ lead: readIp2locationAsn(lines('asn-v6'), 6), fill: readDbipAsn(lines('dbip-asn'), 6) }),
      },
    }

    // A rebuild of the release in service (`force`) gets a name of its own, so the file in service is never overwritten.
    const name = pointer?.file === `ip-${release}.sqlite` ? `ip-${release}-${Date.now().toString(36)}.sqlite` : `ip-${release}.sqlite`
    const file = join(options.dir, name)
    log(`building ${name}`)
    const report = await buildIpDatabase({ file, release, input, sources, layers: { location: LOCATION_SOURCES, network: NETWORK_SOURCES } })
    const refusal = checkBuild(report, inService?.stats ?? null, options)
    if (refusal) {
      rmSync(file, { force: true })
      throw new IpRefreshError(`the new IP database was not put in service: ${refusal}`)
    }

    const next = { file: name, release, activatedAt: new Date().toISOString() }
    const pointerFile = join(options.dir, IP_POINTER_FILE)
    writeFileSync(`${pointerFile}.part`, `${JSON.stringify(next, null, 2)}\n`)
    renameSync(`${pointerFile}.part`, pointerFile)
    prune(options.dir, new Set([name, ...(pointer?.file ? [pointer.file] : [])]))
    return { status: 'built', report, previous: inService?.release ?? null }
  }
  finally {
    // Downloads are only needed for one build: kept neither after it nor after a failure.
    if (!options.offline)
      rmSync(sourcesDir, { recursive: true, force: true })
  }
}
