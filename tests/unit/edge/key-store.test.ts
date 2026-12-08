import type { EdgeKeyRow, EdgeProjectFacts } from '../../../app/Edge/keyStore'
import { describe, expect, it } from 'bun:test'
import { edgeKeyEntry, edgeKeyStatus, managedByEdgeStore, releaseEntry } from '../../../app/Edge/keyStore'

const NOW = new Date('2026-12-08T12:00:00Z')
const PROJECT: EdgeProjectFacts = { teamSuspended: false, pinned: false, overlays: false, poi: true }

function row(overrides: Partial<EdgeKeyRow> = {}): EdgeKeyRow {
  return {
    key_hash: 'a'.repeat(64),
    kind: 'publishable',
    scopes: '["geocode"]',
    allowed_origins: '["https://Shop.example/"]',
    allowed_ips: '[]',
    expires_at: null,
    revoked_at: null,
    suspended_at: null,
    owner_type: 'Project',
    owner_id: '1',
    ...overrides,
  }
}

describe('edgeKeyStatus (#62)', () => {
  it('lists a standing geocode key with its origins normalised and its plan\'s points of interest', () => {
    expect(edgeKeyStatus(row(), PROJECT, NOW)).toEqual({ kind: 'publishable', origins: ['https://shop.example'], poi: true })
    expect(edgeKeyStatus(row({ kind: 'secret', allowed_origins: '["https://ignored.example"]', scopes: ['*'] }), { ...PROJECT, poi: false }, NOW)).toEqual({ kind: 'secret', origins: [], poi: false })
  })

  it('carries an expiry still ahead, and drops one already past', () => {
    expect(edgeKeyStatus(row({ expires_at: '2026-12-09T00:00:00Z' }), PROJECT, NOW)?.expires).toBe(Date.parse('2026-12-09T00:00:00Z'))
    expect(edgeKeyStatus(row({ expires_at: '2026-12-08T11:59:59Z' }), PROJECT, NOW)).toBeNull()
  })

  it('leaves to the origin every key whose checks or answers the edge cannot reproduce', () => {
    expect(edgeKeyStatus(row({ scopes: '["tiles"]' }), PROJECT, NOW)).toBeNull()
    expect(edgeKeyStatus(row({ allowed_ips: '["203.0.113.7"]' }), PROJECT, NOW)).toBeNull()
    expect(edgeKeyStatus(row({ allowed_origins: '[]' }), PROJECT, NOW)).toBeNull()
    expect(edgeKeyStatus(row({ revoked_at: '2026-12-01' }), PROJECT, NOW)).toBeNull()
    expect(edgeKeyStatus(row({ suspended_at: '2026-12-01' }), PROJECT, NOW)).toBeNull()
    expect(edgeKeyStatus(row({ owner_type: 'Team' }), PROJECT, NOW)).toBeNull()
    expect(edgeKeyStatus(row({ kind: 'other' }), PROJECT, NOW)).toBeNull()
    expect(edgeKeyStatus(row(), { ...PROJECT, teamSuspended: true }, NOW)).toBeNull()
    expect(edgeKeyStatus(row(), { ...PROJECT, pinned: true }, NOW)).toBeNull()
    expect(edgeKeyStatus(row(), { ...PROJECT, overlays: true }, NOW)).toBeNull()
  })
})

describe('edge key store entries (#62)', () => {
  it('fingerprints equal statuses equally, and carries the expiry for KV', () => {
    const a = edgeKeyEntry({ kind: 'secret', origins: [], poi: false })
    expect(a).toEqual(edgeKeyEntry({ poi: false, origins: [], kind: 'secret' } as never))
    expect(a.expires).toBeUndefined()
    expect(edgeKeyEntry({ kind: 'secret', origins: [], poi: false, expires: 5 }).expires).toBe(5)
    expect(edgeKeyEntry({ kind: 'secret', origins: [], poi: true }).fingerprint).not.toBe(a.fingerprint)
  })

  it('writes the release only when there is one', () => {
    expect(releaseEntry('r1')?.value).toBe('r1')
    expect(releaseEntry(null)).toBeNull()
    expect(releaseEntry('')).toBeNull()
  })

  it('manages key hashes and the release entry, nothing else', () => {
    expect(managedByEdgeStore('release')).toBe(true)
    expect(managedByEdgeStore('f'.repeat(64))).toBe(true)
    expect(managedByEdgeStore('notes:owner')).toBe(false)
    expect(managedByEdgeStore('F'.repeat(64))).toBe(false)
  })
})
