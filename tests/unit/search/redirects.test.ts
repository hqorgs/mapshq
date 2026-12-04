import type { StreetDocument } from '../../../app/Search/StreetIndex'
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { idStability } from '../../../app/Search/idStability'
import { computeRedirects, openRedirects, readRedirects, REDIRECTS_FILE, writeRedirects } from '../../../app/Search/redirects'

const doc = (id: string, name: string, lat: number, lng: number, extra: Partial<StreetDocument> = {}): StreetDocument => ({
  id,
  kind: 'street',
  name,
  locality: ['paris'],
  country: 'FR',
  location: { lat, lng },
  importance: 1,
  ...extra,
})

const TODAY = '2026-12-04'
const options = { today: TODAY, tombstoneDays: 365 }
const successors = (map: Map<string, { successor: string | null }>) => Object.fromEntries([...map].map(([id, row]) => [id, row.successor]))

const root = mkdtempSync(join(tmpdir(), 'mapshq-redirects-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('id redirects (#58)', () => {
  it('redirects a merged document to the nearest successor with the same identity, and tombstones the rest', () => {
    const before = [
      doc('1', 'rue de la paix', 48.869, 2.331),
      doc('2', 'rue de rivoli', 48.86, 2.34),
      doc('3', 'rue disparue', 48.87, 2.35),
      // Same name, but another locality: no successor among Paris streets.
      doc('4', 'rue de la paix', 45.76, 4.83, { locality: ['lyon'] }),
      // Same name and place, but a place, not a street.
      doc('5', 'paris', 48.85, 2.35, { kind: 'place' }),
    ]
    const after = [
      doc('10', 'rue de la paix', 48.8695, 2.3315),
      doc('11', 'rue de la paix', 48.9, 2.4), // the same name farther away loses to the nearer one
      doc('2', 'rue de rivoli', 48.86, 2.34),
      doc('12', 'paris', 48.8566, 2.3522, { kind: 'place' }),
    ]
    const { redirects, counts } = computeRedirects(before, after, new Map(), options)
    expect(successors(redirects)).toEqual({ 1: '10', 3: null, 4: null, 5: '12' })
    expect(redirects.get('3')!.since).toBe(TODAY)
    expect(counts).toEqual({ kept: 1, moved: 2, gone: 2, carried: 0, expired: 0, rows: 4 })
  })

  it('does not merge across the radius', () => {
    const { redirects } = computeRedirects([doc('1', 'rue longue', 48.8, 2.3)], [doc('2', 'rue longue', 48.82, 2.3)], new Map(), options)
    expect(redirects.get('1')!.successor).toBeNull()
  })

  it('carries the previous table forward, resolving chains, dropping ids that came back', () => {
    // Release 1 had 1 and 7; release 2 merged 1 into 2 and removed 7; release 3 merges 2 into 3 and brings 7 back.
    const since = '2026-11-01'
    const previous = new Map([['1', { successor: '2', since }], ['7', { successor: null, since }], ['8', { successor: '9', since }], ['9', { successor: '8', since }]])
    const { redirects, counts } = computeRedirects([doc('2', 'rue a', 48.8, 2.3)], [doc('3', 'rue a', 48.8001, 2.3), doc('7', 'rue b', 48.81, 2.3)], previous, options)
    expect(redirects.get('1')).toEqual({ successor: '3', since })
    expect(redirects.get('2')).toEqual({ successor: '3', since: TODAY })
    expect(redirects.has('7')).toBe(false)
    // A cycle, which a correct build never writes, resolves to a tombstone instead of looping.
    expect(redirects.get('8')!.successor).toBeNull()
    expect(counts.carried).toBe(3)
  })

  it('forgets tombstones after the grace period and keeps merge redirects for good', () => {
    const previous = new Map([
      ['1', { successor: null, since: '2025-12-04' }],
      ['2', { successor: null, since: '2025-12-03' }],
      ['3', { successor: '10', since: '2020-01-01' }],
    ])
    const { redirects, counts } = computeRedirects([], [doc('10', 'rue a', 48.8, 2.3)], previous, options)
    expect(successors(redirects)).toEqual({ 1: null, 3: '10' })
    expect(counts.expired).toBe(1)
  })

  it('writes, reads and serves the table, with uint64 ids beyond the signed range', () => {
    const big = (2n ** 64n - 5n).toString()
    const map = new Map([['1', { successor: '10', since: TODAY }], ['3', { successor: null, since: TODAY }], [big, { successor: '2', since: TODAY }]])
    writeRedirects(root, map, { release: 'b', previous: 'a' })
    expect(readRedirects(root)).toEqual(map)
    const file = openRedirects(join(root, REDIRECTS_FILE))
    try {
      expect(file.get('1')).toBe('10')
      expect(file.get('3')).toBeNull()
      expect(file.get(big)).toBe('2')
      expect(file.get('99')).toBeUndefined()
      expect(file.get('not a number')).toBeUndefined()
    }
    finally {
      file.close()
    }
    expect(readRedirects(join(root, 'missing')).size).toBe(0)
  })

  it('counts redirected street and address ids as kept', () => {
    const set = (...ids: string[]) => new Set(ids)
    const before = { streets: set('1', '2', '3'), addresses: set('1:5', '1:7', '2:1') }
    const after = { streets: set('10', '2'), addresses: set('10:5', '2:1') }
    const result = idStability(before, after, new Map([['1', { successor: '10', since: TODAY }], ['3', { successor: null, since: TODAY }]]))
    expect(result.streets).toEqual({ before: 3, kept: 2, added: 1, share: 2 / 3 })
    // 1:5 follows its street to 10:5; 1:7 is not on the successor.
    expect(result.addresses).toEqual({ before: 3, kept: 2, added: 1, share: 2 / 3 })
  })
})
