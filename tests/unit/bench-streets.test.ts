import { describe, expect, it } from 'bun:test'
import { countsSql, LAUNCH_COUNTRIES, OVERTURE_GAPS, overturePath, renderReport, splitSql } from '../../app/Data/bench/streets'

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

  it('counts a gap country built from its own source as measured documents, not scaled by the split (#26)', () => {
    const report = renderReport({
      release: '2026-11-18.0',
      counts: [{ country: 'FR', addresses: 26_000_000, street_keys: 2_000_000, no_street: 0, no_number: 10 }],
      split: { country: 'FR', keys: 100, keys_fine: 100, keys_coarse: 100 },
      query: 'SELECT 1',
      splitQuery: 'SELECT 2',
      measuredAt: '2026-12-01',
    })
    const gb = OVERTURE_GAPS.find(g => g.name === 'United Kingdom')!.measured!
    expect(report).toContain(`| United Kingdom | 0 | ${gb.documents.toLocaleString('en-US')} |`)
    expect(report).not.toContain('Royal Mail PAF scale')
    // Split factor 1: documents = FR keys + the estimated gaps' keys + Great Britain's measured documents.
    const perKey = 13
    const estimated = OVERTURE_GAPS.filter(g => !g.measured).reduce((s, g) => s + g.addresses / perKey, 0)
    const total = Math.round(2_000_000 + estimated + gb.documents).toLocaleString('en-US')
    expect(report).toContain(`Tier 1 street documents: **${total} to ${total}**`)
  })
})
