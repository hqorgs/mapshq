/**
 * CI guard (#94): ensures committed `.env.production` contains no plaintext
 * secret values. Every sensitive key must either be empty or encrypted with
 * dotenvx (`encrypted:...`). Public encryption keys (`DOTENV_PUBLIC_KEY_*`)
 * and non-secret configuration variables are permitted in plaintext.
 */

import { readFileSync } from 'node:fs'
import process from 'node:process'

const SECRET_KEY_PATTERN = /(?:SECRET|PRIVATE|PASSWORD|PASS|TOKEN|API_KEY|ACCESS_KEY|APP_KEY|HASH_KEY|DSN|SSH_KEY|WEBHOOK_SECRET|COMMSHQ_KEY|LOGHQ_.*KEY|BUGHQ_.*KEY|STATUSHQ_.*KEY)/i
const ALLOWED_PLAINTEXT_KEYS = new Set([
  'DOTENV_PUBLIC_KEY',
  'DOTENV_PUBLIC_KEY_PRODUCTION',
  'DOTENV_PUBLIC_KEY_STAGING',
  'MAPS_DEMO_KEY', // intentionally publishable browser key restricted to mapshq.org origins
])

export interface PlaintextSecretViolation {
  line: number
  key: string
}

/** Parses an env file and returns every secret key holding a non-empty unencrypted value. */
export function findPlaintextSecrets(content: string): PlaintextSecretViolation[] {
  const violations: PlaintextSecretViolation[] = []
  const lines = content.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim()
    if (!trimmed || trimmed.startsWith('#'))
      continue
    const match = trimmed.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/)
    if (!match)
      continue
    const key = match[1]!
    if (ALLOWED_PLAINTEXT_KEYS.has(key) || !SECRET_KEY_PATTERN.test(key))
      continue
    const raw = match[2]!.trim().replace(/^["']|["']$/g, '')
    if (!raw)
      continue
    if (!raw.startsWith('encrypted:'))
      violations.push({ line: i + 1, key })
  }
  return violations
}

if (import.meta.main) {
  const files = process.argv.slice(2)
  const targets = files.length ? files : ['.env.production']
  let failed = false
  for (const file of targets) {
    const violations = findPlaintextSecrets(readFileSync(file, 'utf8'))
    if (violations.length) {
      failed = true
      for (const v of violations)
        console.error(`${file}:${v.line}: plaintext secret detected for ${v.key} (encrypt with ./buddy env:set)`)
    }
  }
  if (failed)
    process.exit(1)
  console.log(`Checked ${targets.join(', ')}: no plaintext secrets found.`)
}
