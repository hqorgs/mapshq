import type { PoiRow } from '../../app/Data/Pois'
import type { GoldenRow } from '../../app/Search/golden'
import { beforeAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { placeCountry, toPoiDocument } from '../../app/Data/Pois'
import { toSearchDocument } from '../../app/Data/StreetDocument'
import { evaluateGolden, judgeGolden } from '../../app/Search/golden'
import { readGoldenFile } from '../../app/Search/goldenSearch'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../app/Search/suggest'
import { sampleDocuments, sampleStore } from '../fixtures/sample'

/**
 * Golden queries for well-known places (#145), one or more in every launch
 * country, on real data: tests/fixtures/poi-golden.jsonl holds the Overture
 * places whose names contain each row's expected text, in its country, so
 * every landmark competes with the places that share its name. The rows go
 * through the build's own filters (open, named, categorized, at least
 * `poi.minConfidence`) and document builder, then through suggest with
 * `types=poi`, as `buddy maps:golden --pois` runs them against a release.
 *
 * Regenerate the fixture after changing the rows or the pinned Overture
 * release: `buddy bench:poi --golden-fixture`.
 */

const ROWS = readGoldenFile('tests/golden/poi.jsonl')
const FIXTURE = 'tests/fixtures/poi-golden.jsonl'

let index: MemoryStreetIndex
let places: PoiRow[] = []

beforeAll(async () => {
  places = (await Bun.file(FIXTURE).text()).split('\n').filter(Boolean).map(l => JSON.parse(l) as PoiRow)
  const wanted = new Set(config.mapshq.countries)
  const docs = places
    .filter(p => p.confidence >= config.mapshq.poi.minConfidence)
    .flatMap((p) => {
      const country = placeCountry(p, wanted)
      const doc = country ? toPoiDocument(p, country) : null
      return doc ? [toSearchDocument(doc)] : []
    })
  index = new MemoryStreetIndex()
  await index.createRelease('poi-golden')
  // The address fixture too: a landmark must win against streets and places that share its words.
  await index.import('poi-golden', [...sampleDocuments(), ...docs])
  await index.activate('poi-golden')
})

const search = async ({ q, countries, types, proximity }: Pick<GoldenRow, 'q' | 'countries' | 'types' | 'proximity'>) => {
  const { body } = await suggest({ q, params: { limit: 5, ...(countries ? { countries } : {}), ...(types ? { types } : {}), ...(proximity ? { proximity } : {}) } }, { index, store: sampleStore(), attribution: () => '' }, { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 10_000, poi: true })
  return body.results.map(r => ({ id: r.id, text: r.text }))
}

describe('golden queries: points of interest', () => {
  it('has rows for every launch country, each asking for points of interest in its own country', () => {
    expect(new Set(ROWS.map(r => r.country))).toEqual(new Set(config.mapshq.countries))
    for (const row of ROWS) {
      expect(row).toMatchObject({ class: 'clean', types: ['poi'], countries: [row.country] })
      expect(row.expectText).toBeTruthy()
    }
  })

  it('finds every well-known place by its name, among the places that share it', async () => {
    const reports = await evaluateGolden(ROWS, search)
    const misses = reports.flatMap(r => r.failures.map(f => `${r.country} ${JSON.stringify(f.q)} rank ${f.rank ?? '-'}`))
    expect(misses).toEqual([])
    expect(judgeGolden(reports, { clean: 1, typo: 0 }).ok).toBe(true)
  })

  it('reads the fixture as real Overture places of every launch country', () => {
    const countries = new Set(places.map(p => placeCountry(p, new Set(config.mapshq.countries))).filter(Boolean))
    expect(countries).toEqual(new Set(config.mapshq.countries))
  })
})
