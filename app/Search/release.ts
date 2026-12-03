/**
 * Index releases on the serving side (#15, #41).
 *
 * A release is one directory of build artifacts (#39):
 *
 *   <artifacts>/<release>/streets-<shard>.jsonl[.zst]   Tier 1 documents
 *   <artifacts>/<release>/addr-<shard>.sqlite (+ manifest)   Tier 2 store
 *   <artifacts>/<release>/release.json   the sources it was built from, with their dates
 *
 * The release pointer (`config.mapshq.release.pointer`) names the one both
 * tiers serve. It is written atomically (temp file, then rename), so a
 * reader sees the old pointer or the new one, never half of either.
 */

import type { SourceDates } from './attribution'
import type { StreetDocument, StreetIndex } from './StreetIndex'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { config } from '@stacksjs/config'
import { streetDocumentProblems, toSearchDocument } from '../Data/StreetDocument'

export interface ReleasePointer {
  release: string
  /** The release directory. */
  dir: string
  activatedAt: string
}

const RELEASE_ID = /^[\w.-]{1,100}$/
/** Tier 1 files: street documents (#34) and place documents (#29), one JSON object per line. */
const STREET_FILE = /^(?:streets|places)-[a-z0-9][a-z0-9-]*\.jsonl(?:\.zst)?$/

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
  return { release: pointer.release, dir: pointer.dir, activatedAt: String(pointer.activatedAt ?? '') }
}

/** Point both tiers at `release` in `dir`. */
export function writePointer(release: string, dir: string, path = config.mapshq.release.pointer): ReleasePointer {
  const pointer: ReleasePointer = { release, dir, activatedAt: new Date().toISOString() }
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(pointer, null, 2)}\n`)
  renameSync(tmp, path)
  return pointer
}

/** The Tier 1 document files of a release directory, sorted. */
export function streetFiles(dir: string): string[] {
  if (!existsSync(dir))
    throw new ReleaseError(`no release directory at ${dir}`)
  return readdirSync(dir).filter(f => STREET_FILE.test(f)).sort().map(f => join(dir, f))
}

/** Every Tier 1 document of a release, checked line by line; a bad line fails with its file and line number. */
export function* readStreetDocuments(dir: string): Generator<StreetDocument> {
  for (const file of streetFiles(dir)) {
    const raw = readFileSync(file)
    const text = new TextDecoder().decode(file.endsWith('.zst') ? Bun.zstdDecompressSync(raw) : raw)
    let line = 0
    for (const row of text.split('\n')) {
      line++
      if (!row.trim())
        continue
      const doc: unknown = JSON.parse(row)
      const problems = streetDocumentProblems(doc)
      if (problems.length)
        throw new ReleaseError(`${file}:${line}: ${problems.join('; ')}`)
      yield toSearchDocument(doc as Parameters<typeof toSearchDocument>[0])
    }
  }
}

/** Import a release's Tier 1 documents into `index` and make it the active one. */
export async function loadRelease(index: StreetIndex, release: string, dir: string): Promise<{ documents: number }> {
  const files = streetFiles(dir)
  if (!files.length)
    throw new ReleaseError(`${dir} has no streets-<shard>.jsonl[.zst] files`)
  await index.createRelease(release)
  const result = await index.import(release, readStreetDocuments(dir))
  if (result.failed)
    throw new ReleaseError(`${result.failed} documents of ${release} did not import: ${result.errors.slice(0, 3).join('; ')}`)
  await index.activate(release)
  return { documents: result.imported }
}
