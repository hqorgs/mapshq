import type { CLI } from '@stacksjs/types'
import type { SignedSelfHostedLicence } from '../Support/Enterprise/licence'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import process from 'node:process'
import { log } from '@stacksjs/logging'
import { MANIFEST_FILE, ManifestError, readManifest, verifyRelease } from '../Data/Manifest'
import { verifySelfHostedLicence } from '../Support/Enterprise/licence'

/**
 * Check a self-hosted release (#199) offline: the signed licence must cover
 * every country the release's manifest (#39) lists, and every file must
 * match the manifest's size and sha256 (streamed, so multi-gigabyte shards
 * are fine).
 */
export async function verifySelfHostedInstall(
  dir: string,
  licence: SignedSelfHostedLicence,
  signingSecret: string,
): Promise<{ ok: boolean, verifiedFiles: number, release?: string, countries?: string[], error?: string }> {
  let manifest
  try {
    manifest = readManifest(dir)
  }
  catch (error) {
    return { ok: false, verifiedFiles: 0, error: error instanceof ManifestError ? error.message : String(error) }
  }
  const countries = Object.keys(manifest.countries).sort()
  const lic = verifySelfHostedLicence(licence, signingSecret, { requiredCountries: countries })
  if (!lic.valid)
    return { ok: false, verifiedFiles: 0, release: manifest.release, countries, error: lic.reason }
  const problems = await verifyRelease(dir, manifest)
  if (problems.length)
    return { ok: false, verifiedFiles: manifest.files.length - problems.length, release: manifest.release, countries, error: problems.join('; ') }
  return { ok: true, verifiedFiles: manifest.files.length, release: manifest.release, countries }
}

/**
 * `./buddy maps:install <release>` (#199): verify the offline self-hosted
 * licence and every file of a release directory (or its manifest.json)
 * against the release manifest before it is loaded.
 */
export default function (buddy: CLI): void {
  buddy
    .command('maps:install <release>', 'Verify offline licence & checksums and install a self-hosted MapsHQ release')
    .option('--licence <path>', 'Path to signed self-hosted licence JSON')
    .option('--secret <secret>', 'Offline licence verification key')
    .action(async (release: string, options: { licence?: string, secret?: string }) => {
      if (!existsSync(release)) {
        log.error(`[maps:install] Release not found: ${release}`)
        process.exitCode = 1
        return
      }
      const dir = statSync(release).isDirectory() ? release : basename(release) === MANIFEST_FILE ? dirname(release) : ''
      if (!dir) {
        log.error(`[maps:install] ${release} is neither a release directory nor its ${MANIFEST_FILE}`)
        process.exitCode = 1
        return
      }
      const licencePath = options.licence ?? 'mapshq-licence.json'
      if (!existsSync(licencePath)) {
        log.error(`[maps:install] Licence file not found: ${licencePath}`)
        process.exitCode = 1
        return
      }
      const licence = JSON.parse(readFileSync(licencePath, 'utf8')) as SignedSelfHostedLicence
      const secret = options.secret ?? process.env.MAPSHQ_LICENCE_SECRET ?? ''
      const res = await verifySelfHostedInstall(dir, licence, secret)
      if (!res.ok) {
        log.error(`[maps:install] Installation aborted: ${res.error}`)
        process.exitCode = 1
        return
      }
      log.info(`[maps:install] Verified ${res.verifiedFiles} file(s) of release ${res.release} (${res.countries!.join(', ')}); load it with buddy maps:load --dir ${dir} --release ${res.release}`)
    })
}
