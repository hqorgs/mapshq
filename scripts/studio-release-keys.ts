/**
 * The keys a MapsHQ Studio release needs (#139), out of the committed
 * `.env.production` and into the release workflow's step outputs.
 *
 * `./buddy env:get` decrypts the file with DOTENV_PRIVATE_KEY_PRODUCTION, the
 * one secret GitHub holds. Every value is masked before it is written: GitHub
 * hides only the secrets it stores itself, and these are not among them.
 *
 *   bun scripts/studio-release-keys.ts            # all of them, for a release
 *   bun scripts/studio-release-keys.ts --storage  # the bucket's key alone, for a withdrawal
 */
import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import process from 'node:process'

export const STORAGE_KEYS = ['STUDIO_AWS_ACCESS_KEY_ID', 'STUDIO_AWS_SECRET_ACCESS_KEY'] as const

export const RELEASE_KEYS = [
  'APPLE_CERTIFICATE_BASE64',
  'APPLE_CERTIFICATE_PASSWORD',
  'APPLE_TEAM_ID',
  'APP_STORE_CONNECT_API_KEY_ID',
  'APP_STORE_CONNECT_API_ISSUER_ID',
  'APP_STORE_CONNECT_API_KEY',
  'DESKTOP_UPDATE_PRIVATE_KEY',
  ...STORAGE_KEYS,
] as const

/** The names in `wanted` that have no usable value. One still encrypted counts as missing. */
export function missingKeys(values: Record<string, unknown>, wanted: readonly string[]): string[] {
  return wanted.filter((name) => {
    const value = values[name]
    return typeof value !== 'string' || !value.trim() || value.startsWith('encrypted:')
  })
}

/** GitHub masks a line at a time, so a PEM file needs one command for each of its lines. */
export function maskCommands(value: string): string[] {
  return value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => `::add-mask::${line}`)
}

/** A step output that may span lines, closed by a delimiter the value cannot contain. */
export function stepOutput(name: string, value: string, delimiter: string = `end_${randomUUID()}`): string {
  return `${name}<<${delimiter}\n${value}\n${delimiter}\n`
}

async function main(): Promise<number> {
  const output = process.env.GITHUB_OUTPUT
  if (!output) {
    console.error('GITHUB_OUTPUT is not set. This runs in the Studio release workflow.')
    return 1
  }

  const wanted = process.argv.includes('--storage') ? STORAGE_KEYS : RELEASE_KEYS
  const values: Record<string, string> = {}
  for (const name of wanted) {
    const run = Bun.spawnSync(['./buddy', 'env:get', name, '--file', '.env.production'], { stdout: 'pipe', stderr: 'pipe' })
    if (run.exitCode === 0)
      values[name] = run.stdout.toString().trim()
  }

  const missing = missingKeys(values, wanted)
  for (const name of missing)
    console.log(`::error::${name} could not be read from .env.production (DEPLOY.md, MapsHQ Studio releases).`)
  if (missing.length)
    return 1

  for (const name of wanted) {
    for (const command of maskCommands(values[name]!))
      console.log(command)
  }
  for (const name of wanted)
    appendFileSync(output, stepOutput(name, values[name]!))
  console.log(`Read ${wanted.length} keys.`)
  return 0
}

if (import.meta.main)
  process.exit(await main())
