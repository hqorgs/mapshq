import type { GoldenRow, GoldenSearch } from '../../app/Search/golden'
import { beforeAll, describe, expect, it } from 'bun:test'
import { evaluateGolden, judgeGolden } from '../../app/Search/golden'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../app/Search/suggest'
import { sampleDocuments, sampleStore } from '../fixtures/sample'

/**
 * Hand-written golden edge cases (#59): postcode-first queries, German
 * compound abbreviations, proximity disambiguation, and bilingual alternate
 * street names. All rows are pinned so any relevance regression fails CI.
 */
const EDGE_CASES: GoldenRow[] = [
  { q: '75008 rue de miromesnil', class: 'clean', country: 'FR', expectId: 'mhq:street:4001', pinned: true },
  { q: 'hauptstr 12 berlin', class: 'clean', country: 'DE', expectText: 'Hauptstraße 12', pinned: true },
  { q: 'hauptstrasse 14 10827', class: 'clean', country: 'DE', expectText: 'Hauptstraße 14', pinned: true },
  { q: '10 downing st london', class: 'clean', country: 'GB', proximity: { lat: 51.5034, lng: -0.1276 }, expectText: '10 Downing Street', pinned: true },
  { q: '1600 pennsylvania ave nw', class: 'clean', country: 'US', expectId: 'mhq:address:1001:1600', pinned: true },
  { q: '100 pennsylvania ave pittsburgh', class: 'clean', country: 'US', expectId: 'mhq:address:1002:100', pinned: true },
  { q: 'heol y frenhines cardiff', class: 'clean', country: 'GB', expectText: 'Queen Street', pinned: true },
]

let search: GoldenSearch

beforeAll(async () => {
  const index = new MemoryStreetIndex()
  await index.createRelease('edge-cases')
  const docs = [
    ...sampleDocuments(),
    {
      id: '9901',
      kind: 'street' as const,
      name: 'queen street',
      name_alt: ['heol y frenhines'],
      locality: ['cardiff', 'caerdydd'],
      region: ['wales'],
      postcodes: ['cf10'],
      country: 'GB',
      location: { lat: 51.4816, lng: -3.1791 },
      importance: 500_000,
      addresses: 0,
      display: { street: 'Queen Street', locality: 'Cardiff', region: 'Wales', postcode: 'CF10' },
      source: 'os-open-names-gb',
    },
  ]
  await index.import('edge-cases', docs)
  await index.activate('edge-cases')
  const store = sampleStore()
  search = async ({ q, proximity, countries }) => {
    const { body } = await suggest(
      { q, params: { limit: 5, ...(proximity ? { proximity } : {}), ...(countries ? { countries } : {}) } },
      { index, store, attribution: () => '' },
      { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 2000 },
    )
    return body.results.map(r => ({ id: (r as { id?: string }).id, text: r.text }))
  }
})

describe('golden edge cases (#59)', () => {
  it('passes pinned postcode-first, German compound, proximity, and bilingual cases', async () => {
    const reports = await evaluateGolden(EDGE_CASES, search, { keystrokes: true })
    expect(reports.flatMap(r => r.failures)).toEqual([])
    expect(judgeGolden(reports)).toEqual({ ok: true, reasons: [] })
  })
})
