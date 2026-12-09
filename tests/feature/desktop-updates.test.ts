import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { http } from '@stacksjs/testing'
import { signArtifact, validateDesktopFeed, verifyArtifactSignature } from '../../app/Support/desktopUpdateFeed'

let workDir: string
let feedFile: string
let publicKeyPem: string
let privateKeyPem: string
const prevFeedPath = process.env.DESKTOP_UPDATES_FEED_PATH
const prevPubKey = process.env.DESKTOP_UPDATE_PUBLIC_KEY

describe('MapsHQ Studio signed update feed (#139)', () => {
  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), 'mapshq-desktop-feed-'))
    feedFile = join(workDir, 'updates.json')
    const pair = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    })
    publicKeyPem = pair.publicKey
    privateKeyPem = pair.privateKey
  })

  afterAll(() => {
    if (prevFeedPath === undefined) delete process.env.DESKTOP_UPDATES_FEED_PATH
    else process.env.DESKTOP_UPDATES_FEED_PATH = prevFeedPath
    if (prevPubKey === undefined) delete process.env.DESKTOP_UPDATE_PUBLIC_KEY
    else process.env.DESKTOP_UPDATE_PUBLIC_KEY = prevPubKey
    rmSync(workDir, { recursive: true, force: true })
  })

  it('verifies Ed25519 artifact signatures and rejects tampered manifests', () => {
    const sha = 'a'.repeat(64)
    const url = 'https://releases.mapshq.org/studio/1.0.0/MapsHQ-Studio-arm64.dmg'
    const sig = signArtifact('1.0.0', 'darwin-aarch64', { url, sha256: sha }, privateKeyPem)

    const validManifest = {
      version: '1.0.0',
      pub_date: '2026-12-08T00:00:00Z',
      notes: 'Initial signed MapsHQ Studio release.',
      platforms: {
        'darwin-aarch64': { url, sha256: sha, signature: sig },
      },
    }

    expect(verifyArtifactSignature('1.0.0', 'darwin-aarch64', validManifest.platforms['darwin-aarch64'], publicKeyPem)).toBe(true)
    expect(validateDesktopFeed(validManifest, publicKeyPem)).toEqual({ valid: true, errors: [] })

    // Tampering with the SHA-256 or URL invalidates the signature immediately.
    const tampered = {
      ...validManifest,
      platforms: {
        'darwin-aarch64': { url, sha256: 'b'.repeat(64), signature: sig },
      },
    }
    const check = validateDesktopFeed(tampered, publicKeyPem)
    expect(check.valid).toBe(false)
    expect(check.errors[0]).toContain('failed Ed25519 verification')
  })

  it('serves 404 when unpublished, 200 for a valid signed feed, and 302 download redirects', async () => {
    process.env.DESKTOP_UPDATES_FEED_PATH = join(workDir, 'missing.json')
    process.env.DESKTOP_UPDATE_PUBLIC_KEY = publicKeyPem
    expect((await http.get('/api/desktop/updates.json')).status).toBe(404)

    const armUrl = 'https://releases.mapshq.org/studio/1.1.0/MapsHQ-Studio-arm64.dmg'
    const x64Url = 'https://releases.mapshq.org/studio/1.1.0/MapsHQ-Studio-x64.dmg'
    const shaArm = '1'.repeat(64)
    const shaX64 = '2'.repeat(64)
    writeFileSync(feedFile, JSON.stringify({
      version: '1.1.0',
      pub_date: '2026-12-08T12:00:00Z',
      notes: 'Faster map playground.',
      platforms: {
        'darwin-aarch64': { url: armUrl, sha256: shaArm, signature: signArtifact('1.1.0', 'darwin-aarch64', { url: armUrl, sha256: shaArm }, privateKeyPem) },
        'darwin-x86_64': { url: x64Url, sha256: shaX64, signature: signArtifact('1.1.0', 'darwin-x86_64', { url: x64Url, sha256: shaX64 }, privateKeyPem) },
      },
    }))
    process.env.DESKTOP_UPDATES_FEED_PATH = feedFile

    const feedRes = await http.get('/api/desktop/updates.json')
    expect(feedRes.status).toBe(200)
    const body = await feedRes.json() as { version: string }
    expect(body.version).toBe('1.1.0')

    const armRes = await http.get('/api/desktop/download?arch=arm64')
    expect(armRes.status).toBe(302)
    expect(armRes.headers.get('location')).toBe(armUrl)

    const x64Res = await http.get('/api/desktop/download?arch=x64')
    expect(x64Res.status).toBe(302)
    expect(x64Res.headers.get('location')).toBe(x64Url)
  })
})
