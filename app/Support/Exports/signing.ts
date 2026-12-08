import { createHmac, timingSafeEqual } from 'node:crypto'
import { config } from '@stacksjs/config'

function signingKey(): string {
  return String(config.app.key || 'mapshq-export-signing-key')
}

export function signExportDownload(publicId: string, expiresEpochSec: number): string {
  return createHmac('sha256', signingKey())
    .update(`export:${publicId}:${expiresEpochSec}`)
    .digest('hex')
    .slice(0, 32)
}

export function verifyExportDownload(publicId: string, expiresEpochSec: number, sig: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!Number.isFinite(expiresEpochSec) || expiresEpochSec < nowSec) return false
  const expected = signExportDownload(publicId, expiresEpochSec)
  if (sig.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
}

export function exportDownloadUrl(publicId: string, expiresAtIso: string): string {
  const raw = String(config.app.url || 'https://api.mapshq.org').replace(/\/$/, '')
  const origin = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
  const exp = Math.floor(Date.parse(expiresAtIso) / 1000)
  const sig = signExportDownload(publicId, exp)
  return `${origin}/v1/exports/${publicId}/download?exp=${exp}&sig=${sig}`
}
