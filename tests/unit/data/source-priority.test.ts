import { describe, expect, it } from 'bun:test'
// Import business-streets before SourcePriority and sources/index to guard against
// circular module-initialization TDZ errors.
import { BUSINESS_STREET_SLUGS, BUSINESS_STREETS_INPUT_COLUMNS } from '../../../app/Data/sources/business-streets'
import { SOURCE_MAPPINGS } from '../../../app/Data/sources'
import { PROVIDER_RANK, slugRank, sourceTable } from '../../../app/Data/SourcePriority'

describe('SourcePriority and business-streets module initialization', () => {
  it('loads business-streets directly without circular TDZ failures', () => {
    expect(BUSINESS_STREET_SLUGS).toContain('overture-business-ph')
    expect(BUSINESS_STREET_SLUGS).toContain('overture-business-ie')
    expect(SOURCE_MAPPINGS['business-streets']!.inputColumns).toBe(BUSINESS_STREETS_INPUT_COLUMNS)
  })

  it('ranks business street sources below registers and OpenAddresses (#396)', () => {
    for (const slug of BUSINESS_STREET_SLUGS)
      expect(slugRank(slug), slug).toBe(4)
    expect(slugRank('overture-us-nad')).toBeUndefined()

    const table = sourceTable([
      { slug: 'ie-valuation', provider: 'national' },
      { slug: 'openaddresses-gr', provider: 'openaddresses' },
      { slug: 'overture-business-ie', provider: 'overture' },
      { slug: 'overture-business-ph', provider: 'overture' },
      { slug: 'osm-ph', provider: 'osm' },
    ])
    expect(table.rank.get('ie-valuation')).toBe(PROVIDER_RANK.national)
    expect(table.rank.get('openaddresses-gr')).toBe(PROVIDER_RANK.openaddresses)
    expect(table.rank.get('overture-business-ie')).toBe(4)
    expect(table.rank.get('overture-business-ph')).toBe(4)
    expect(table.rank.get('osm-ph')).toBe(PROVIDER_RANK.osm)
    expect(table.cut.get('osm-ph')).toBe('osm-ph')
    expect(table.cut.get('overture-business-ph')).toBe('merged')
  })
})
