/**
 * Index releases on the serving side (#15, #41).
 *
 * A release is one directory of build artifacts (#39):
 *
 *   <artifacts>/<release>/streets-<shard>.jsonl[.zst]   Tier 1 documents
 *   <artifacts>/<release>/places-<shard>.jsonl[.zst], postcodes-<shard>.jsonl[.zst]   Tier 1 places (#29) and postcode areas (#30)
 *   <artifacts>/<release>/pois-<shard>.jsonl[.zst]   Tier 1 points of interest (#145)
 *   <artifacts>/<release>/addr-<shard>.sqlite (+ manifest)   Tier 2 store
 *   <artifacts>/<release>/release.json   the sources it was built from, with their dates
 *
 * The release pointer (`config.mapshq.release.pointer`) names the one both
 * tiers serve. It is written atomically (temp file, then rename), so a
 * reader sees the old pointer or the new one, never half of either.
 */

import type { SourceDates } from './attribution'
import type { StreetDocument, StreetIndex } from './StreetIndex'
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline'
import { createZstdDecompress } from 'node:zlib'
import { config } from '@stacksjs/config'
import { dispatchAsync } from '@stacksjs/events'
import { streetDocumentProblems, toSearchDocument } from '../Data/StreetDocument'
import { needsZstdDecoder } from '../Support/zstd'
import { SqliteStreetIndex, tier1FileName } from './SqliteStreetIndex'

export interface ReleasePointer {
  release: string
  /** The release directory. */
  dir: string
  activatedAt: string
  /** The release this one replaced, for `buddy maps:rollback` (#41); null for the first. */
  previous?: { release: string, dir: string } | null
}

const RELEASE_ID = /^[\w.-]{1,100}$/
/** Tier 1 files: street (#34), place (#29), postcode (#30) and point-of-interest (#145) documents, one JSON object per line. */
const STREET_FILE = /^(?:(?:streets|places|postcodes|pois)-[a-z0-9][a-z0-9-]*|places|pois)\.jsonl(?:\.zst)?$/

export class ReleaseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReleaseError'
  }
}

/** `release.json`: what a release was built from, so credit lines can carry the dates their licences ask for (ADR 0003, #44). */
export interface ReleaseInfo {
  release: string
  builtAt: string
  /** Per `DataSource` slug: the source version and its dates. */
  sources: Record<string, SourceDates>
}

export const RELEASE_INFO_FILE = 'release.json'

export function writeReleaseInfo(dir: string, info: ReleaseInfo): void {
  writeFileSync(join(dir, RELEASE_INFO_FILE), `${JSON.stringify(info, null, 2)}\n`)
}

/** The release's `release.json`, or null when it has none. */
export function readReleaseInfo(dir: string): ReleaseInfo | null {
  const file = join(dir, RELEASE_INFO_FILE)
  if (!existsSync(file))
    return null
  const info = JSON.parse(readFileSync(file, 'utf8')) as Partial<ReleaseInfo>
  if (typeof info.release !== 'string' || typeof info.sources !== 'object' || info.sources === null)
    throw new ReleaseError(`${file} is not a release info file`)
  return { release: info.release, builtAt: String(info.builtAt ?? ''), sources: info.sources }
}

/** The directory of release `id` under the local artifacts path. */
export function releaseDir(id: string, artifacts = config.mapshq.artifacts.path): string {
  if (!RELEASE_ID.test(id))
    throw new ReleaseError(`not a release id: ${id}`)
  return join(artifacts, id)
}

/** The active release, or null when none has been loaded. */
export function readPointer(path = config.mapshq.release.pointer): ReleasePointer | null {
  if (!existsSync(path))
    return null
  const pointer = JSON.parse(readFileSync(path, 'utf8')) as Partial<ReleasePointer>
  if (typeof pointer.release !== 'string' || typeof pointer.dir !== 'string')
    throw new ReleaseError(`${path} is not a release pointer`)
  const previous = pointer.previous && typeof pointer.previous.release === 'string' && typeof pointer.previous.dir === 'string'
    ? { release: pointer.previous.release, dir: pointer.previous.dir }
    : null
  return { release: pointer.release, dir: pointer.dir, activatedAt: String(pointer.activatedAt ?? ''), previous }
}

/** Point both tiers at `release` in `dir`, remembering the release it replaces. */
export function writePointer(release: string, dir: string, path = config.mapshq.release.pointer, previous: ReleasePointer['previous'] = null): ReleasePointer {
  const pointer: ReleasePointer = { release, dir, activatedAt: new Date().toISOString(), previous }
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(pointer, null, 2)}\n`)
  renameSync(tmp, path)
  return pointer
}

/**
 * Make `release` the one both tiers serve, and announce it: the pointer is
 * written first, so a listener that reads it (the changelog, #129) sees the
 * new release. Loading the release that is already live rewrites the pointer
 * and announces nothing.
 */
export async function activateRelease(release: string, dir: string, path = config.mapshq.release.pointer): Promise<ReleasePointer> {
  let current: ReleasePointer | null = null
  try {
    current = readPointer(path)
  }
  catch {
    // A pointer that cannot be read is replaced; there is no previous release to name.
  }
  // Reloading the live release keeps the release it had replaced as the rollback target.
  const previous = current && current.release !== release ? { release: current.release, dir: current.dir } : (current?.previous ?? null)
  const pointer = writePointer(release, dir, path, previous)
  if (current?.release !== release)
    await dispatchAsync('release:activated', { release, previous: current?.release ?? null, dir, activatedAt: pointer.activatedAt })
  return pointer
}

/** The Tier 1 document files of a release directory, sorted. */
export function streetFiles(dir: string): string[] {
  if (!existsSync(dir))
    throw new ReleaseError(`no release directory at ${dir}`)
  return readdirSync(dir).filter(f => STREET_FILE.test(f)).sort().map(f => join(dir, f))
}

function parseStreetLine(file: string, line: number, row: string): StreetDocument {
  const doc: unknown = JSON.parse(row)
  const problems = streetDocumentProblems(doc)
  if (problems.length)
    throw new ReleaseError(`${file}:${line}: ${problems.join('; ')}`)
  return toSearchDocument(doc as Parameters<typeof toSearchDocument>[0])
}

/**
 * Stream every Tier 1 document of a release line by line with constant memory
 * (< 10 MB even for multi-gigabyte zstd shards), checking each line as it goes.
 */
export async function* streamStreetDocuments(dir: string): AsyncGenerator<StreetDocument> {
  for (const file of streetFiles(dir)) {
    const raw = createReadStream(file)
    const input = needsZstdDecoder(file) ? raw.pipe(createZstdDecompress()) : raw
    const rl = createInterface({ input, crlfDelay: Infinity })
    let line = 0
    try {
      for await (const row of rl) {
        line++
        if (!row.trim())
          continue
        yield parseStreetLine(file, line, row)
      }
    }
    finally {
      rl.close()
      raw.destroy()
    }
  }
}

/**
 * Synchronous reader for small fixtures/tests; production loaders should use
 * `streamStreetDocuments` so multi-GB `.jsonl.zst` shards never sit whole in RAM.
 */
export function* readStreetDocuments(dir: string): Generator<StreetDocument> {
  const decoder = new TextDecoder()
  for (const file of streetFiles(dir)) {
    const raw = readFileSync(file)
    const text = decoder.decode(needsZstdDecoder(file) ? Bun.zstdDecompressSync(raw) : raw)
    let line = 0
    let pos = 0
    const len = text.length
    while (pos < len) {
      let end = text.indexOf('\n', pos)
      if (end === -1)
        end = len
      line++
      const row = text.slice(pos, end).trim()
      pos = end + 1
      if (!row)
        continue
      yield parseStreetLine(file, line, row)
    }
  }
}

/** The release's `tier1-<release>.sqlite` when `index` can adopt it (MAPS_ENGINE=sqlite) and it is in `dir`; else null. */
export function shippedTier1File(index: StreetIndex, release: string, dir: string): string | null {
  if (!(index instanceof SqliteStreetIndex))
    return null
  const file = join(dir, tier1FileName(release))
  return existsSync(file) ? file : null
}

/** Import a release's Tier 1 documents into `index` in a single streaming pass and make it active. */
export async function loadRelease(index: StreetIndex, release: string, dir: string): Promise<{ documents: number }> {
  // A release shipped as one SQLite file (#224) is taken as it is, not imported.
  const shipped = shippedTier1File(index, release, dir)
  if (shipped) {
    const { documents } = await (index as SqliteStreetIndex).adopt(release, shipped)
    try {
      await index.activate(release)
    }
    catch (error) {
      await index.drop(release).catch(() => {})
      throw error
    }
    return { documents }
  }
  const files = streetFiles(dir)
  if (!files.length)
    throw new ReleaseError(`${dir} has no streets-<shard>.jsonl[.zst] files`)
  await index.createRelease(release)
  try {
    const result = await index.import(release, streamStreetDocuments(dir))
    if (result.failed)
      throw new ReleaseError(`${result.failed} documents of ${release} did not import: ${result.errors.slice(0, 3).join('; ')}`)
    if (!result.imported)
      throw new ReleaseError(`${dir} has no Tier 1 documents (streets-<shard>.jsonl[.zst])`)
    await index.activate(release)
    return { documents: result.imported }
  }
  catch (error) {
    // Drop the half-imported release, so a retry starts clean instead of
    // failing with "already exists" until the process restarts.
    await index.drop(release).catch(() => {})
    throw error
  }
}
