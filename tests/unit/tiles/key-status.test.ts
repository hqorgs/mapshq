import type { TileKeyRow } from '../../../app/Tiles/keyStatus'
import { describe, expect, it } from 'bun:test'
import { diffTileKeys, tileKeyEntry, tileKeyStatus } from '../../../app/Tiles/keyStatus'

const NOW = new Date('2026-12-07T12:00:00Z')
const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

function row(overrides: Partial<TileKeyRow> = {}): TileKeyRow {
  return {
    key_hash: HASH_A,
    kind: 'publishable',
    scopes: '["geocode","tiles"]',
    allowed_origins: '["https://Shop.example/","https://*.example.com"]',
    expires_at: null,
    revoked_at: null,
    suspended_at: null,
    owner_type: 'Project',
    owner_id: '1',
    ...overrides,
  }
}

describe('tileKeyStatus (#159)', () => {
  it('publishes a standing publishable tiles key with its origins normalised', () => {
    expect(tileKeyStatus(row(), false, NOW)).toEqual({ active: true, origins: ['https://*.example.com', 'https://shop.example'] })
  })

  it('accepts the * scope', () => {
    expect(tileKeyStatus(row({ scopes: ['*'] }), false, NOW)?.active).toBe(true)
  })

  it('carries a future expiry in Unix milliseconds', () => {
    const expires = new Date(NOW.getTime() + 3_600_000)
    expect(tileKeyStatus(row({ expires_at: expires.toISOString() }), false, NOW)?.expires).toBe(expires.getTime())
  })

  it('leaves out every key that may not load tiles now', () => {
    const past = new Date(NOW.getTime() - 1).toISOString()
    expect(tileKeyStatus(row({ kind: 'secret' }), false, NOW)).toBeNull()
    expect(tileKeyStatus(row({ scopes: '["geocode"]' }), false, NOW)).toBeNull()
    expect(tileKeyStatus(row({ revoked_at: past }), false, NOW)).toBeNull()
    expect(tileKeyStatus(row({ suspended_at: past }), false, NOW)).toBeNull()
    expect(tileKeyStatus(row({ expires_at: past }), false, NOW)).toBeNull()
    expect(tileKeyStatus(row({ owner_type: 'User' }), false, NOW)).toBeNull()
    expect(tileKeyStatus(row(), true, NOW)).toBeNull()
  })
})

describe('diffTileKeys (#159)', () => {
  const entry = tileKeyEntry({ active: true, origins: ['https://shop.example'] })

  it('writes new entries with their fingerprint and leaves matching ones alone', () => {
    const desired = new Map([[HASH_A, entry], [HASH_B, entry]])
    const { put, remove, unchanged } = diffTileKeys(desired, [{ name: HASH_A, metadata: { v: entry.fingerprint } }], NOW)
    expect(unchanged).toBe(1)
    expect(remove).toEqual([])
    expect(put).toEqual([{ key: HASH_B, value: '{"active":true,"origins":["https://shop.example"]}', metadata: { v: entry.fingerprint } }])
  })

  it('rewrites an entry whose value changed', () => {
    const changed = tileKeyEntry({ active: true, origins: ['https://other.example'] })
    const { put } = diffTileKeys(new Map([[HASH_A, changed]]), [{ name: HASH_A, metadata: { v: entry.fingerprint } }], NOW)
    expect(put.map(p => p.key)).toEqual([HASH_A])
  })

  it('deletes key hashes no longer wanted, and never touches other names', () => {
    const { put, remove } = diffTileKeys(new Map(), [{ name: HASH_A, metadata: { v: 'x' } }, { name: 'config:something' }], NOW)
    expect(put).toEqual([])
    expect(remove).toEqual([HASH_A])
  })

  it('gives KV the expiry when it is far enough ahead, and only then', () => {
    const later = NOW.getTime() + 3_600_000
    const soon = NOW.getTime() + 30_000
    const { put } = diffTileKeys(new Map([
      [HASH_A, tileKeyEntry({ active: true, origins: [], expires: later })],
      [HASH_B, tileKeyEntry({ active: true, origins: [], expires: soon })],
    ]), [], NOW)
    expect(put.find(p => p.key === HASH_A)?.expiration).toBe(Math.floor(later / 1000))
    expect(put.find(p => p.key === HASH_B)?.expiration).toBeUndefined()
    expect(JSON.parse(put.find(p => p.key === HASH_B)!.value).expires).toBe(soon)
  })

  it('fingerprints equal statuses equally', () => {
    expect(tileKeyEntry({ active: true, origins: ['a'] }).fingerprint).toBe(tileKeyEntry({ active: true, origins: ['a'] }).fingerprint)
    expect(tileKeyEntry({ active: true, origins: ['a'] }).fingerprint).not.toBe(tileKeyEntry({ active: true, origins: ['b'] }).fingerprint)
  })
})
