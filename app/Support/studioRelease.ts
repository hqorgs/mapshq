/**
 * The published MapsHQ Studio release (#139), for the download page and
 * `buddy studio:withdraw`.
 *
 * `buddy release:desktop` writes the signed update manifests, the disk images
 * and `release.json` to the disk `macos.updates` names in config/desktop.ts;
 * the framework serves the manifests and files at `/api/updates`. This only
 * reads what is there.
 */
import type { ReleaseRecord } from '@stacksjs/desktop-build/update-feed'
import { releaseRecordKey, storageUpdateStore, updateManifestKey } from '@stacksjs/desktop-build/update-feed'
import { log } from '@stacksjs/logging'
import { Storage } from '@stacksjs/storage'
import desktop from '../../config/desktop'

/** How long the page keeps what it read, a missing release included. */
const CACHE_MS = 5 * 60_000

export interface StudioUpdates {
  disk?: string
  prefix?: string
  channel?: string
}

export interface StudioDownload {
  arch: 'arm64' | 'x64'
  url: string
  sha256: string
  /** Megabytes, one decimal. */
  megabytes: number
}

export interface StudioRelease {
  version: string
  publishedAt: string
  downloads: StudioDownload[]
}

/** `macos.updates`, or null while Studio has no update key and so no releases. */
export function studioUpdates(): StudioUpdates | null {
  return (desktop.macos as { updates?: StudioUpdates }).updates ?? null
}

/** The disk images of a release record, Apple silicon first. A target that is not a Mac's is left out. */
export function studioDownloads(record: Pick<ReleaseRecord, 'targets'>): StudioDownload[] {
  return record.targets
    .flatMap((target) => {
      const arch = target.target === 'darwin-arm64' ? 'arm64' as const : target.target === 'darwin-x64' ? 'x64' as const : null
      const dmg = target.downloads.find(d => (d.format ?? d.name.split('.').pop()) === 'dmg')
      return arch && dmg && dmg.url.startsWith('https://')
        ? [{ arch, url: dmg.url, sha256: dmg.sha256, megabytes: Math.round(dmg.bytes / 1e5) / 10 }]
        : []
    })
    .sort((a, b) => a.arch.localeCompare(b.arch))
}

/** The release the channel offers now, or null when there is none. */
export async function readStudioRelease(updates: StudioUpdates): Promise<StudioRelease | null> {
  const stored = await (await storageUpdateStore(updates.disk)).read(releaseRecordKey(updates))
  if (!stored)
    return null
  const record = JSON.parse(stored) as ReleaseRecord
  const downloads = studioDownloads(record)
  return downloads.length ? { version: record.version, publishedAt: record.publishedAt, downloads } : null
}

let cached: { at: number, value: Promise<StudioRelease | null> } | undefined

/** For tests, and after a withdrawal in the same process. */
export function clearStudioRelease(): void {
  cached = undefined
}

/** What the download page shows. A disk that cannot be read is logged and shown as no release. */
export function studioRelease(updates: StudioUpdates | null = studioUpdates(), now = Date.now()): Promise<StudioRelease | null> {
  if (!updates)
    return Promise.resolve(null)
  if (!cached || now - cached.at >= CACHE_MS) {
    const value = readStudioRelease(updates).catch((error) => {
      log.warn(`MapsHQ Studio: the published release could not be read: ${error instanceof Error ? error.message : String(error)}`)
      return null
    })
    cached = { at: now, value }
  }
  return cached.value
}

/**
 * Take the release a channel offers out of the feed: its update manifests and
 * its download record. Installed apps then find nothing to update to, and the
 * page offers no download. The files themselves stay, so a download under way
 * finishes. Answers what was removed.
 */
export async function withdrawStudioRelease(updates: StudioUpdates): Promise<string[]> {
  const disk = Storage.disk(updates.disk as Parameters<typeof Storage.disk>[0])
  const keys = [
    ...['arm64', 'x64'].map(architecture => updateManifestKey({ ...updates, platform: 'darwin', architecture })),
    releaseRecordKey(updates),
  ]
  const removed: string[] = []
  for (const key of keys) {
    if (await disk.fileExists(key)) {
      await disk.deleteFile(key)
      removed.push(key)
    }
  }
  clearStudioRelease()
  return removed
}
