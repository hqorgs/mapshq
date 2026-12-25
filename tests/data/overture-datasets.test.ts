import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveSourceSlug } from '../../app/Data/sources'
import { OVERTURE_DATASETS } from '../../app/Data/sources/overture'
import { BUSINESS_STREET_SLUGS } from '../../app/Data/sources/business-streets'

// The datasets of Overture release 2026-11-18.0 in the launch countries, and
// the coverage matrix whose rows carry each licence decision.
const listing = JSON.parse(readFileSync(join(import.meta.dir, '../fixtures/overture-datasets.json'), 'utf8')) as { release: string, datasets: Record<string, string[]> }
const matrix = JSON.parse(readFileSync(join(import.meta.dir, '../../database/data/coverage-matrix.json'), 'utf8')) as {
  overtureRelease: string
  countries: Array<{ code: string, inOverture: boolean, blockedSources?: string[] }>
  sources: Array<{ slug: string, country: string, provider: string, tier: string, status: string }>
}
const addressRows = new Map(matrix.sources.filter(s => s.provider === 'overture' && s.tier === 'address').map(s => [s.slug, s]))

describe('Overture dataset rules (#22)', () => {
  it('were listed from the release the coverage matrix reviewed', () => {
    expect(listing.release).toBe(matrix.overtureRelease)
  })

  it('give every launch country with Overture addresses rules, and the others none', () => {
    for (const country of matrix.countries) {
      if (country.inOverture) {
        expect(OVERTURE_DATASETS[country.code]?.length ?? 0, country.code).toBeGreaterThan(0)
        expect(listing.datasets[country.code]?.length ?? 0, country.code).toBeGreaterThan(0)
      }
      else {
        expect(OVERTURE_DATASETS[country.code], country.code).toBeUndefined()
      }
    }
    expect(Object.keys(OVERTURE_DATASETS).sort()).toEqual(matrix.countries.filter(c => c.inOverture).map(c => c.code).sort())
  })

  it('resolve every listed dataset to an Overture address row of its own country', () => {
    const unmapped: string[] = []
    for (const [country, datasets] of Object.entries(listing.datasets)) {
      for (const dataset of datasets) {
        const slug = resolveSourceSlug(OVERTURE_DATASETS[country] ?? [], dataset)
        if (!slug) {
          unmapped.push(`${country} ${dataset}`)
          continue
        }
        expect(addressRows.get(slug)?.country, `${dataset} -> ${slug}`).toBe(country)
      }
    }
    expect(unmapped).toEqual([])
  })

  it('name only matrix rows, and reach each of them', () => {
    const named = new Set(Object.values(OVERTURE_DATASETS).flatMap(rules => rules.map(r => r.slug)))
    expect([...named].filter(slug => !addressRows.has(slug))).toEqual([])
    // The addresses of businesses come from the places theme, not from a dataset of the address theme (#323).
    expect([...addressRows.keys()].filter(slug => !named.has(slug) && !BUSINESS_STREET_SLUGS.includes(slug))).toEqual([])
  })

  it('send each US dataset to its licence row', () => {
    const us = OVERTURE_DATASETS.US!
    const cases: Array<[string, string]> = [
      ['National Address Database', 'overture-us-nad'],
      ['us/ca/los_angeles', 'overture-us-public-domain'],
      ['us/ma/statewide', 'overture-us-public-domain'],
      ['us/ca/sacramento', 'overture-us-cc-by'],
      ['us/fl/hillsborough', 'overture-us-cc-by'],
      ['us/id/ada', 'overture-us-cc-by'],
      ['us/ca/alameda', 'overture-us-ca-fl-public-record'],
      ['us/fl/miami-dade', 'overture-us-ca-fl-public-record'],
      ['us/mn/statewide', 'overture-us-mn'],
      ['us/mi/kent', 'overture-us-mi-counties'],
      ['us/mi/oakland', 'overture-us-mi-oakland'],
      ['us/ms/statewide-east', 'overture-us-ms'],
      ['us/ms/alcorn', 'overture-us-ms'],
      ['us/co/statewide', 'overture-us-co'],
      ['us/or/statewide', 'overture-us-or'],
      ['us/ny/city_of_new_york', 'overture-us-ny-nyc'],
    ]
    for (const [dataset, slug] of cases)
      expect(resolveSourceSlug(us, dataset), dataset).toBe(slug)
    // A county Overture adds in a state with no rule stops staging for review.
    expect(resolveSourceSlug(us, 'us/tx/travis')).toBeUndefined()
    expect(resolveSourceSlug(us, 'us/mi/washtenaw')).toBeUndefined()
  })

  it('keep blocked sources blocked', () => {
    const blocked = (dataset: string, country: string): string | undefined => addressRows.get(resolveSourceSlug(OVERTURE_DATASETS[country]!, dataset)!)?.status
    expect(blocked('ca/yt/province', 'CA')).toBe('blocked')
    expect(blocked('pt/countrywide', 'PT')).toBe('conditional')
    expect(blocked('us/mi/allegan', 'US')).toBe('blocked')
    expect(blocked('us/or/statewide', 'US')).toBe('blocked')
    for (const country of matrix.countries) {
      for (const slug of country.blockedSources ?? []) {
        if (addressRows.has(slug))
          expect(addressRows.get(slug)!.status, slug).toBe('blocked')
      }
    }
  })

  it('leave Bavaria, which Overture does not carry, to review', () => {
    expect(resolveSourceSlug(OVERTURE_DATASETS.DE!, 'de/by/statewide')).toBeUndefined()
    expect(resolveSourceSlug(OVERTURE_DATASETS.DE!, 'de/berlin')).toBe('overture-de-be')
    expect(resolveSourceSlug(OVERTURE_DATASETS.FR!, 'fr/2A/statewide')).toBe('overture-fr')
  })
})
