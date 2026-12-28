import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { profileFor } from '../../../app/Search/profiles'

/** The table of docs/benchmarks/interpolation.md: country, the two shares, what is allowed. */
const rows = readFileSync(resolve('docs/benchmarks/interpolation.md'), 'utf8')
  .split('\n')
  .map(line => /^\| ([A-Z]{2}) \| ([\d.]*)%? ?\| ([\d.]*)%? ?\| ([\d,]+) m(?: \(([\d.]+)%.*)? \|$/.exec(line))
  .filter(row => row !== null)
  .map(([, country, register, business, meters, far]) => ({ country: country!, shares: [register, business].filter(Boolean).map(Number), meters: Number(meters!.replace(',', '')), far: far ? Number(far) : null }))

describe('how far apart two neighbours may be (#416)', () => {
  it('is what was measured, in the profile as in the document', () => {
    expect(rows.length).toBe(34)
    for (const { country, shares, meters, far } of rows) {
      const gap = profileFor(country)!.neighbourGap
      expect({ country, meters: gap?.meters ?? 300 }).toEqual({ country, meters })
      if (gap)
        expect({ country, within: gap.within300m }).toEqual({ country, within: far ?? Math.min(...shares) })
    }
  })

  it('is farther than 300 m only from 90% on, in every measurement', () => {
    for (const { country, shares, meters } of rows)
      expect({ country, farther: meters > 300 }).toEqual({ country, farther: Math.min(...shares) >= 90 })
  })

  it('leaves a country nobody measured at the general limit', () => {
    for (const country of ['FO', 'LI', 'MT', 'SK', 'PH'])
      expect(profileFor(country)?.neighbourGap).toBeUndefined()
  })
})
