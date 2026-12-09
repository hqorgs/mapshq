import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'bun:test'
import { findPlaintextSecrets } from '../../../scripts/check-plaintext-secrets'

describe('plaintext secret guard (#94)', () => {
  it('flags plaintext secret values while allowing encrypted values and public dotenv keys', () => {
    const sample = [
      'DOTENV_PUBLIC_KEY_PRODUCTION="03abc123"',
      'APP_ENV=production',
      'APP_KEY="encrypted:deadbeef"',
      'STRIPE_SECRET_KEY="sk_live_not_encrypted"',
      'DB_PASSWORD=plaintextpass',
      'CLOUDFLARE_API_TOKEN=""',
    ].join('\n')

    expect(findPlaintextSecrets(sample)).toEqual([
      { line: 4, key: 'STRIPE_SECRET_KEY' },
      { line: 5, key: 'DB_PASSWORD' },
    ])
  })

  it('confirms committed .env.production contains zero plaintext secrets', () => {
    const content = readFileSync('.env.production', 'utf8')
    expect(findPlaintextSecrets(content)).toEqual([])
  })
})
