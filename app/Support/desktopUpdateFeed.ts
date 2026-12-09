/**
 * MapsHQ Studio signed desktop update feed (#139).
 *
 * Serves and verifies signed macOS update manifests (`darwin-aarch64`,
 * `darwin-x86_64`) using Ed25519 signatures so tampered feeds or unsigned
 * artifacts are rejected by both the server and the desktop updater.
 */

import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import process from 'node:process'

export interface DesktopPlatformArtifact {
  url: string
  sha256: string
  signature: string
  sizeBytes?: number
}

export interface DesktopReleaseManifest {
  version: string
  pub_date: string
  notes: string
  platforms: Partial<Record<'darwin-aarch64' | 'darwin-x86_64', DesktopPlatformArtifact>>
}

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const SHA256_RE = /^[0-9a-f]{64}$/i

/** Canonical message signed by the release workflow for a platform artifact. */
export function canonicalArtifactMessage(version: string, platform: string, artifact: Pick<DesktopPlatformArtifact, 'url' | 'sha256'>): Buffer {
  return Buffer.from(`mapshq-studio:${version}:${platform}:${artifact.url}:${artifact.sha256.toLowerCase()}`, 'utf8')
}

/** Signs a platform artifact entry with an Ed25519 PEM private key, returning base64. */
export function signArtifact(version: string, platform: string, artifact: Pick<DesktopPlatformArtifact, 'url' | 'sha256'>, privateKeyPem: string): string {
  const key = createPrivateKey(privateKeyPem)
  return sign(null, canonicalArtifactMessage(version, platform, artifact), key).toString('base64')
}

/** Verifies an Ed25519 artifact signature against the pinned public key PEM. */
export function verifyArtifactSignature(version: string, platform: string, artifact: DesktopPlatformArtifact, publicKeyPem: string): boolean {
  if (!artifact.signature || !publicKeyPem)
    return false
  try {
    const key = createPublicKey(publicKeyPem)
    return verify(null, canonicalArtifactMessage(version, platform, artifact), key, Buffer.from(artifact.signature, 'base64'))
  }
  catch {
    return false
  }
}

/** Validates structure, semver, HTTPS URLs, SHA-256 digests, and optional Ed25519 signatures. */
export function validateDesktopFeed(raw: unknown, publicKeyPem?: string): { valid: boolean, errors: string[] } {
  const errors: string[] = []
  if (!raw || typeof raw !== 'object')
    return { valid: false, errors: ['manifest must be a JSON object'] }
  const m = raw as Partial<DesktopReleaseManifest>
  if (!m.version || !SEMVER_RE.test(m.version))
    errors.push('version must be valid semver')
  if (!m.pub_date || Number.isNaN(Date.parse(m.pub_date)))
    errors.push('pub_date must be a valid ISO timestamp')
  if (!m.platforms || typeof m.platforms !== 'object' || Object.keys(m.platforms).length === 0) {
    errors.push('platforms must contain at least one macOS architecture')
  }
  else {
    for (const [plat, art] of Object.entries(m.platforms)) {
      if (!art) continue
      if (!art.url || !art.url.startsWith('https://'))
        errors.push(`${plat}.url must be an https:// URL`)
      if (!art.sha256 || !SHA256_RE.test(art.sha256))
        errors.push(`${plat}.sha256 must be a 64-char hex digest`)
      if (!art.signature)
        errors.push(`${plat}.signature is required`)
      else if (publicKeyPem && m.version && !verifyArtifactSignature(m.version, plat, art, publicKeyPem))
        errors.push(`${plat}.signature failed Ed25519 verification`)
    }
  }
  return { valid: errors.length === 0, errors }
}

export function desktopFeedPath(): string {
  return process.env.DESKTOP_UPDATES_FEED_PATH || 'storage/desktop/updates.json'
}

/** Reads the published desktop update manifest from disk, or null if none is published. */
export function readDesktopFeed(filePath = desktopFeedPath()): DesktopReleaseManifest | null {
  if (!existsSync(filePath))
    return null
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as DesktopReleaseManifest
    const check = validateDesktopFeed(parsed, process.env.DESKTOP_UPDATE_PUBLIC_KEY || undefined)
    return check.valid ? parsed : null
  }
  catch {
    return null
  }
}
