import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { releaseRecordKey, updateManifestKey } from '@stacksjs/desktop-build/update-feed'
import { Storage } from '@stacksjs/storage'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { clearStudioRelease, readStudioRelease, studioDownloads, studioRelease, withdrawStudioRelease } from '../../app/Support/studioRelease'

/**
 * MapsHQ Studio releases (#139): what `/download` reads from the files
 * `buddy release:desktop` published, and taking a bad release out of the feed.
 */

const updates = { disk: 'studio-test', channel: 'stable' }
const sha = 'a'.repeat(64)
let root: string

function target(name: string, version = '1.2.0') {
  return {
    target: name,
    update: { url: `https://mapshq.org/u/${name}.zip`, sha256: sha, bytes: 1 },
    downloads: [
      { name: `Studio-${version}.zip`, format: 'zip', url: `https://mapshq.org/d/${name}.zip`, sha256: sha, bytes: 10 },
      { name: `Studio-${version}.dmg`, format: 'dmg', url: `https://mapshq.org/d/${name}.dmg`, sha256: sha, bytes: 12_340_000 },
    ],
  }
}

async function publish(version = '1.2.0'): Promise<void> {
  const disk = Storage.disk(updates.disk as never)
  await disk.write(releaseRecordKey(updates), JSON.stringify({ version, channel: 'stable', sourceRevision: 'abc', publishedAt: '2026-12-20T10:00:00.000Z', targets: [target('darwin-x64', version), target('darwin-arm64', version)] }))
  for (const architecture of ['arm64', 'x64'])
    await disk.write(updateManifestKey({ ...updates, platform: 'darwin', architecture }), '{}')
  await disk.write('desktop-updates/stable/keep.dmg', 'bytes')
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'studio-release-'))
  Storage.configure(updates.disk, { driver: 'local', root, visibility: 'private' })
  clearStudioRelease()
})

afterEach(() => {
  clearStudioRelease()
  rmSync(root, { recursive: true, force: true })
})

describe('MapsHQ Studio releases (#139)', () => {
  it('has no release before one is published', async () => {
    expect(await readStudioRelease(updates)).toBeNull()
    expect(await studioRelease(null)).toBeNull()
  })

  it('lists the disk image of each kind of Mac, Apple silicon first', async () => {
    await publish()
    expect(await readStudioRelease(updates)).toEqual({
      version: '1.2.0',
      publishedAt: '2026-12-20T10:00:00.000Z',
      downloads: [
        { arch: 'arm64', url: 'https://mapshq.org/d/darwin-arm64.dmg', sha256: sha, megabytes: 12.3 },
        { arch: 'x64', url: 'https://mapshq.org/d/darwin-x64.dmg', sha256: sha, megabytes: 12.3 },
      ],
    })
  })

  it('leaves out other platforms and links that are not https', () => {
    const plain = target('darwin-arm64')
    plain.downloads[1]!.url = 'javascript:alert(1)'
    expect(studioDownloads({ targets: [target('linux-x64'), plain] } as never)).toEqual([])
  })

  it('remembers what it read for five minutes', async () => {
    expect(await studioRelease(updates, 1000)).toBeNull()
    await publish()
    expect(await studioRelease(updates, 1000 + 60_000)).toBeNull()
    expect((await studioRelease(updates, 1000 + 5 * 60_000))?.version).toBe('1.2.0')
  })

  it('shows no release, rather than an error, when the record cannot be read', async () => {
    await Storage.disk(updates.disk as never).write(releaseRecordKey(updates), '{ not json')
    expect(await studioRelease(updates)).toBeNull()
  })

  it('withdraws the manifests and the record and keeps the files', async () => {
    await publish()
    const removed = await withdrawStudioRelease(updates)
    expect(removed).toHaveLength(3)
    const disk = Storage.disk(updates.disk as never)
    for (const key of removed)
      expect(await disk.fileExists(key)).toBe(false)
    expect(await disk.fileExists('desktop-updates/stable/keep.dmg')).toBe(true)
    expect(await readStudioRelease(updates)).toBeNull()
    expect(await withdrawStudioRelease(updates)).toEqual([])
  })
})

describe('/download', () => {
  it('says there is no release yet, and what Studio does', async () => {
    const page = await renderTemplate(resolve('resources/views/download.stx'), { options: await loadStxConfig(), context: { params: {}, query: {} } })
    expect(page).toContain('data-download="none"')
    expect(page).not.toContain('data-download="files"')
    expect(page).toContain('MapsHQ for the Mac')
  })
})
