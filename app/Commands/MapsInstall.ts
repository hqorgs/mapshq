import type { CLI } from '@stacksjs/types'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { log } from '@stacksjs/logging'
import { verifySelfHostedLicence, type SignedSelfHostedLicence } from '../Support/Enterprise/licence'

export interface InstallManifest {
  release: string
  countries: string[]
  artifacts: Array<{ path: string, sha256: string }>
}

/** Verify offline licence + SHA-256 artifact checksums for self-hosted installation (#199). */
export function verifySelfHostedInstall(
  manifest: InstallManifest,
  baseDir: string,
  licence: SignedSelfHostedLicence,
  signingSecret: string,
): { ok: boolean, verifiedFiles: number, error?: string } {
  const lic = verifySelfHostedLicence(licence, signingSecret, { requiredCountries: manifest.countries })
  if (!lic.valid)
    return { ok: false, verifiedFiles: 0, error: lic.reason }

  let verifiedFiles = 0
  for (const art of manifest.artifacts) {
    const full = join(baseDir, art.path)
    if (!existsSync(full))
      return { ok: false, verifiedFiles, error: `Missing artifact file: ${art.path}` }
    const digest = createHash('sha256').update(readFileSync(full)).digest('hex')
    if (digest !== art.sha256)
      return { ok: false, verifiedFiles, error: `Checksum mismatch for ${art.path}` }
    verifiedFiles++
  }
  return { ok: true, verifiedFiles }
}

/**
 * `./buddy maps:install <manifest>` (#199): verify offline self-hosted licence
 * and artifact SHA-256 checksums before placing Tier 1 / Tier 2 release files.
 */
export default function (buddy: CLI): void {
  buddy
    .command('maps:install <manifest>', 'Verify offline licence & checksums and install a self-hosted MapsHQ release')
    .option('--licence <path>', 'Path to signed self-hosted licence JSON')
    .option('--secret <secret>', 'Offline licence verification key')
    .action((manifestPath: string, options: { licence?: string, secret?: string }) => {
      if (!existsSync(manifestPath)) {
        log.error(`[maps:install] Manifest not found: ${manifestPath}`)
        process.exitCode = 1
        return
      }
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as InstallManifest
      const licencePath = options.licence ?? 'mapshq-licence.json'
      if (!existsSync(licencePath)) {
        log.error(`[maps:install] Licence file not found: ${licencePath}`)
        process.exitCode = 1
        return
      }
      const licence = JSON.parse(readFileSync(licencePath, 'utf8')) as SignedSelfHostedLicence
      const secret = options.secret ?? process.env.MAPSHQ_LICENCE_SECRET ?? ''
      const res = verifySelfHostedInstall(manifest, join(manifestPath, '..'), licence, secret)
      if (!res.ok) {
        log.error(`[maps:install] Installation aborted: ${res.error}`)
        process.exitCode = 1
        return
      }
      log.info(`[maps:install] Verified ${res.verifiedFiles} artifact(s) for release ${manifest.release} (${manifest.countries.join(', ')})`)
    })
}
