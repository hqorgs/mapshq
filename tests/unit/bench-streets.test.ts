import { describe, expect, it } from 'bun:test'
import { countsSql, LAUNCH_COUNTRIES, overturePath, renderReport, splitSql } from '../../app/Data/bench/streets'

describe('benchmark B0 queries', () => {
  it('rejects anything that is not an Overture release id', () => {
    expect(() => overturePath('latest')).toThrow()
    expect(() => overturePath('2026-11-18.0\'; DROP')).toThrow()
    expect(overturePath('2026-11-18.0')).toBe('s3://overturemaps-us-west-2/release/2026-11-18.0/theme=addresses/type=address/*')
  })

  it('covers North America and Europe only', () => {
    expect(LAUNCH_COUNTRIES).toContain('US')
    expect(LAUNCH_COUNTRIES).toContain('FR')
    expect(LAUNCH_COUNTRIES).not.toContain('BR')
    expect(LAUNCH_COUNTRIES).not.toContain('JP')
    expect(countsSql('2026-11-18.0')).toContain('\'US\', \'CA\', \'MX\'')
  })

  it('cannot inject through a country code', () => {
    expect(splitSql('2026-11-18.0', 'FR\' OR 1=1 --')).toContain('country = \'FROR\'')
  })

  it('renders a verdict against the 35M gate', () => {
    const report = renderReport({
      release: '2026-11-18.0',
      counts: [{ country: 'FR', addresses: 26_000_000, street_keys: 2_000_000, no_street: 0, no_number: 10 }],
      split: { country: 'FR', keys: 100, keys_fine: 130, keys_coarse: 105 },
      query: 'SELECT 1',
      splitQuery: 'SELECT 2',
      measuredAt: '2026-12-01',
    })
    expect(report).toContain('PASS')
    expect(report).toContain('| FR | 26,000,000 | 2,000,000 | 13.0 |')
    expect(report).toContain('estimates')
  })
})
