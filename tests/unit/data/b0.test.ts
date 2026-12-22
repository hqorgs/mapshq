import { describe, expect, it } from 'bun:test'
import { b0Counts, rowsAgainstB0 } from '../../../app/Data/b0'

describe('staged rows against benchmark B0 (#22)', () => {
  const report = (over: object = {}) => ({ mapping: 'overture-addresses', country: 'LU', version: '2026-11-18.0', rowsBefore: 179_699, ...over })

  it('compares the rows staging read with B0\'s count of the same release', () => {
    expect(rowsAgainstB0(report())).toBe(0)
    expect(rowsAgainstB0(report({ rowsBefore: 161_729 }))).toBeCloseTo(-0.1, 3)
  })

  it('has nothing to compare for another release, another source or a country B0 only estimated', () => {
    expect(rowsAgainstB0(report({ version: '2026-12-16.0' }))).toBeUndefined()
    expect(rowsAgainstB0(report({ mapping: 'us-nad', country: 'US' }))).toBeUndefined()
    expect(b0Counts('HU')).toBeUndefined()
    expect(rowsAgainstB0(report({ country: 'XX' }))).toBeUndefined()
  })
})
