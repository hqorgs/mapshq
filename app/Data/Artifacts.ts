/**
 * Releases on object storage (#39): upload with verification, the
 * `latest.json` pointer, retention, checking a published release, and
 * fetching one back.
 *
 * The bucket is the `artifacts` disk of config/filesystems.ts, S3 or
 * S3-compatible. A release lives under `<prefix>/<release>/`, files named as in
 * its manifest (app/Data/Manifest.ts), `manifest.json` uploaded last: a prefix
 * that has a manifest is a complete upload.
 *
 * Every file is streamed from disk, hashed on the way and checked against the
 * manifest; S3 also stores the sha256 as object metadata. A file whose sha256
 * equals the same file of the previous release is copied inside the bucket
 * instead of uploaded again (the writers are deterministic, so unchanged
 * content gives the same bytes).
 */

import type { StorageAdapter } from '@stacksjs/storage'
import type { GateVerdict, LatestPointer, ReleaseManifest } from './Manifest'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { Storage } from '@stacksjs/storage'
import { tryAgain, steadily } from './Downloads'
import { hashFile, LATEST_FILE, latestPointer, MANIFEST_FILE, manifestText, parseLatestPointer, parseManifest, writeManifest } from './Manifest'

export const ARTIFACT_DISK = 'artifacts'

export class ArtifactError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ArtifactError'
  }
}

/** The bucket releases are published to. */
export function artifactDisk(): StorageAdapter {
  if (!Storage.getConfiguredDisks().includes(ARTIFACT_DISK))
    throw new ArtifactError('MAPS_ARTIFACTS_BUCKET is not set, so releases stay local: there is nowhere to publish them')
  return Storage.disk(ARTIFACT_DISK)
}

/** Published releases, or the ones the gate refused, which nothing publishes from. */
export type ArtifactArea = 'releases' | 'refused'

function prefix(area: ArtifactArea = 'releases'): string {
  const { prefix: releases, refusedPrefix } = config.mapshq.artifacts
  return String((area === 'refused' ? refusedPrefix : releases) ?? '').replace(/^\/+|\/+$/g, '')
}

/** The object key of `file` in `release`. */
export function artifactKey(release: string, file: string, area: ArtifactArea = 'releases'): string {
  return [prefix(area), release, file].filter(Boolean).join('/')
}

function latestKey(): string {
  return [prefix(), LATEST_FILE].filter(Boolean).join('/')
}

/** The sha256 of an uploaded object: S3 keeps it as metadata; other disks hash the object. */
export async function remoteSha256(disk: StorageAdapter, key: string): Promise<string> {
  return disk.checksum(key, { algorithm: 'sha256', fromMetadata: true })
}

export async function putVerified(disk: StorageAdapter, key: string, stream: ReadableStream<Uint8Array>, sha256: string): Promise<void> {
  if (typeof disk.putStream !== 'function')
    throw new ArtifactError(`the ${ARTIFACT_DISK} disk cannot stream uploads`)
  const result = await disk.putStream(key, stream, { checksum: 'sha256', expectedChecksum: sha256 })
  const stored = result.checksum ?? await remoteSha256(disk, key)
  if (stored !== sha256)
    throw new ArtifactError(`${key}: uploaded sha256 ${stored.slice(0, 12)}…, expected ${sha256.slice(0, 12)}…`)
}

/** Downloads an object beside `local` and moves it into place once its sha256 is the expected one. */
export async function downloadVerified(disk: StorageAdapter, key: string, local: string, sha256: string, saidBy = 'expected', waits?: readonly number[]): Promise<void> {
  const partial = `${local}.part`
  // The storage's own half-written file: kept between two tries, and none of an earlier process is gone on with.
  const halfWritten = `${partial}.part`
  rmSync(halfWritten, { force: true })
  try {
    // Gigabytes: a connection that closes on the way goes on where it stopped (#453).
    const got = await tryAgain(key, async () => {
      if (typeof disk.downloadTo === 'function')
        return (await steadily(halfWritten, () => disk.downloadTo!(key, partial, { expectedChecksum: sha256, algorithm: 'sha256', resume: true }))).checksum
      if (typeof disk.getStream !== 'function')
        throw new ArtifactError(`the ${ARTIFACT_DISK} disk cannot stream downloads`)
      await Bun.write(partial, new Response(await disk.getStream(key)))
      return (await hashFile(partial)).sha256
    }, waits ? { waits } : {})
    if (got !== sha256)
      throw new ArtifactError(`${key}: downloaded sha256 ${got.slice(0, 12)}…, ${saidBy} ${sha256.slice(0, 12)}…`)
    renameSync(partial, local)
  }
  finally {
    rmSync(partial, { force: true })
    rmSync(halfWritten, { force: true })
  }
}

export interface UploadResult {
  uploaded: string[]
  copied: string[]
  bytes: number
}

/**
 * Upload the release in `dir`, described by `manifest`. `previous` is the
 * published release before it, whose unchanged files are copied rather than
 * uploaded again. `area` keeps a refused release apart from the published ones.
 */
export async function uploadRelease(dir: string, manifest: ReleaseManifest, options: { previous?: ReleaseManifest | null, area?: ArtifactArea, onFile?: (path: string, how: 'uploaded' | 'copied') => void } = {}): Promise<UploadResult> {
  parseManifest(manifest)
  const disk = artifactDisk()
  const result: UploadResult = { uploaded: [], copied: [], bytes: 0 }
  const previous = options.previous && options.previous.release !== manifest.release ? options.previous : null
  for (const file of manifest.files) {
    const key = artifactKey(manifest.release, file.path, options.area)
    const same = previous?.files.find(p => p.path === file.path && p.sha256 === file.sha256)
    if (same && await disk.fileExists(artifactKey(previous!.release, file.path))) {
      await disk.copyFile(artifactKey(previous!.release, file.path), key)
      const stored = await remoteSha256(disk, key)
      if (stored !== file.sha256)
        throw new ArtifactError(`${key}: copied sha256 ${stored.slice(0, 12)}…, expected ${file.sha256.slice(0, 12)}…`)
      result.copied.push(file.path)
      options.onFile?.(file.path, 'copied')
      continue
    }
    await putVerified(disk, key, Bun.file(join(dir, file.path)).stream(), file.sha256)
    result.uploaded.push(file.path)
    result.bytes += file.bytes
    options.onFile?.(file.path, 'uploaded')
  }
  // Last: a prefix with a manifest is a finished upload.
  const text = manifestText(manifest)
  const sha = new Bun.CryptoHasher('sha256').update(text).digest('hex')
  await putVerified(disk, artifactKey(manifest.release, MANIFEST_FILE, options.area), new Blob([text]).stream(), sha)
  return result
}

/** The manifest of a published release, or null when the release has none (not uploaded, or not finished). */
export async function readRemoteManifest(release: string, area: ArtifactArea = 'releases'): Promise<ReleaseManifest | null> {
  const disk = artifactDisk()
  const key = artifactKey(release, MANIFEST_FILE, area)
  if (!await disk.fileExists(key))
    return null
  return parseManifest(JSON.parse(await disk.readToString(key)))
}

/** What `latest.json` names, or null before the first publication. */
export async function readLatest(): Promise<LatestPointer | null> {
  const disk = artifactDisk()
  if (!await disk.fileExists(latestKey()))
    return null
  return parseLatestPointer(JSON.parse(await disk.readToString(latestKey())))
}

/**
 * Point `latest.json` at an uploaded release. Refused unless the gate passed
 * (or was overridden with a reason) and the release's manifest is in the
 * bucket exactly as described, so the pointer never names a release that is
 * not fully there.
 */
export async function publishLatest(manifest: ReleaseManifest, gate: GateVerdict): Promise<LatestPointer> {
  const pointer = latestPointer(manifest, gate)
  const disk = artifactDisk()
  const key = artifactKey(manifest.release, MANIFEST_FILE)
  if (!await disk.fileExists(key))
    throw new ArtifactError(`release ${manifest.release} is not uploaded (no ${key}); latest.json is not moved`)
  const stored = new Bun.CryptoHasher('sha256').update(await disk.readToString(key)).digest('hex')
  if (stored !== pointer.manifestSha256)
    throw new ArtifactError(`the uploaded ${key} differs from the release being published; latest.json is not moved`)
  await disk.write(latestKey(), `${JSON.stringify(pointer, null, 2)}\n`)
  return pointer
}

export interface PruneResult {
  kept: string[]
  removed: string[]
  /** Prefixes without a manifest: uploads that never finished, or are running. Left alone. */
  incomplete: string[]
}

/**
 * Remove releases outside the retention window: the one `latest.json` names,
 * the `keep - 1` built before it, and anything built after it (a release
 * still on its way) stay; older ones go.
 */
export async function pruneReleases(keep = config.mapshq.artifacts.keep): Promise<PruneResult> {
  const disk = artifactDisk()
  const latest = await readLatest()
  const result: PruneResult = { kept: [], removed: [], incomplete: [] }
  if (!latest)
    return result
  const releases: Array<{ release: string, builtAt: string }> = []
  for await (const entry of disk.list(prefix())) {
    if (entry.type !== 'directory')
      continue
    const release = entry.path.replace(/\/+$/, '').split('/').pop()!
    const manifest = await readRemoteManifest(release).catch(() => null)
    if (!manifest)
      result.incomplete.push(release)
    else releases.push({ release, builtAt: manifest.builtAt })
  }
  const current = releases.find(r => r.release === latest.release)
  if (!current)
    throw new ArtifactError(`latest.json names ${latest.release}, which has no manifest in the bucket; nothing pruned`)
  const older = releases.filter(r => r.release !== current.release && r.builtAt <= current.builtAt).sort((a, b) => b.builtAt.localeCompare(a.builtAt))
  const newer = releases.filter(r => r.release !== current.release && r.builtAt > current.builtAt)
  const kept = [current, ...newer, ...older.slice(0, Math.max(0, keep - 1))]
  for (const r of older.slice(Math.max(0, keep - 1))) {
    await disk.deleteDirectory([prefix(), r.release].filter(Boolean).join('/'))
    result.removed.push(r.release)
  }
  result.kept = kept.map(r => r.release).sort()
  return result
}

/**
 * Every way a published release differs from its manifest: a file missing,
 * or one whose sha256 is not the manifest's. `fast` trusts the sha256 S3
 * stored at upload; otherwise every object is downloaded and hashed.
 */
export async function verifyRemoteRelease(release: string, options: { fast?: boolean } = {}): Promise<{ manifest: ReleaseManifest | null, problems: string[] }> {
  const disk = artifactDisk()
  const manifest = await readRemoteManifest(release)
  if (!manifest)
    return { manifest: null, problems: [`release ${release} has no ${MANIFEST_FILE} in the bucket`] }
  const problems: string[] = []
  for (const file of manifest.files) {
    const key = artifactKey(release, file.path)
    if (!await disk.fileExists(key)) {
      problems.push(`${file.path} is missing`)
      continue
    }
    const sha = await disk.checksum(key, { algorithm: 'sha256', fromMetadata: options.fast === true })
    if (sha !== file.sha256)
      problems.push(`${file.path} has sha256 ${sha.slice(0, 12)}…, the manifest says ${file.sha256.slice(0, 12)}…`)
  }
  return { manifest, problems }
}

/**
 * Downloads the files of a published release whose kind is in `kinds` into
 * `dir`, each checked against the release's manifest, and writes the
 * manifest itself last. A file already in `dir` with the right sha256 is
 * kept. A build fetches the previous release's Tier 1 documents and redirect
 * table this way to carry its ids forward (#58) when the release is not on
 * the builder's disk.
 */
export async function fetchRelease(release: string, dir: string, kinds: readonly ReleaseManifest['files'][number]['kind'][], only: (file: ReleaseManifest['files'][number]) => boolean = () => true, area: ArtifactArea = 'releases'): Promise<{ manifest: ReleaseManifest, fetched: string[], kept: string[] }> {
  const disk = artifactDisk()
  const manifest = await readRemoteManifest(release, area)
  if (!manifest)
    throw new ArtifactError(`release ${release} has no ${MANIFEST_FILE} in the bucket${area === 'refused' ? ' among the refused ones' : ''}`)
  mkdirSync(dir, { recursive: true })
  const fetched: string[] = []
  const kept: string[] = []
  for (const file of manifest.files.filter(f => kinds.includes(f.kind) && only(f))) {
    const local = join(dir, file.path)
    if (existsSync(local) && (await hashFile(local)).sha256 === file.sha256) {
      kept.push(file.path)
      continue
    }
    const key = artifactKey(release, file.path, area)
    await downloadVerified(disk, key, local, file.sha256, 'the manifest says')
    fetched.push(file.path)
  }
  writeManifest(dir, manifest)
  return { manifest, fetched, kept }
}
