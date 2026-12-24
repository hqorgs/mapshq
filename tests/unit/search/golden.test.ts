import type { GoldenRow, GoldenSearch } from '../../../app/Search/golden'
import { beforeAll, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { evaluateGolden, expandRows, judgeGolden, rankOf, typoVariant } from '../../../app/Search/golden'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../../app/Search/suggest'
import { sampleDocuments, sampleStore } from '../../fixtures/sample'

const ROWS = readFileSync(join(import.meta.dir, '../../golden/sample.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l) as GoldenRow)

let search: GoldenSearch

beforeAll(async () => {
  const index = new MemoryStreetIndex()
  await index.createRelease('sample')
  await index.import('sample', sampleDocuments())
  await index.activate('sample')
  const store = sampleStore()
  search = async ({ q, proximity, countries }) => {
    const { body } = await suggest({ q, params: { limit: 5, ...(proximity ? { proximity } : {}), ...(countries ? { countries } : {}) } }, { index, store, attribution: () => '' }, { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 2000 })
    return body.results.map(r => ({ id: (r as { id?: string }).id, text: r.text }))
  }
})

describe('golden-query suite (#59)', () => {
  it('passes every row of the sample, pinned reference queries included', async () => {
    const reports = await evaluateGolden(ROWS, search, { keystrokes: true })
    expect(reports.flatMap(r => r.failures)).toEqual([])
    expect(judgeGolden(reports)).toEqual({ ok: true, reasons: [] })
    const us = reports.find(r => r.country === 'US')!
    expect(us.byClass.clean).toEqual({ rows: 3, recallAt1: 1, recallAt5: 1 })
    expect(us.medianKeystrokes).toBeGreaterThan(0)
  })

  it('reports the same with several searches at once, never more than asked for, a country at a time', async () => {
    const rows = expandRows(ROWS, 1)
    const alone = await evaluateGolden(rows, search, { keystrokes: true })
    let running = 0
    let most = 0
    const seen: string[] = []
    const together = await evaluateGolden(rows, async (request) => {
      most = Math.max(most, ++running)
      await Bun.sleep(1)
      const hits = await search(request)
      running--
      return hits
    }, { keystrokes: true, concurrency: 4, onReport: report => seen.push(report.country) })
    expect(together).toEqual(alone)
    expect(most).toBeGreaterThan(1)
    expect(most).toBeLessThanOrEqual(4)
    expect(seen).toEqual(alone.map(report => report.country))
  })

  it('generates the same typo variants from the same seed, never in numbers or first letters', () => {
    const a = typoVariant('1600 pennsylvania avenue', 7)
    expect(a).toBe(typoVariant('1600 pennsylvania avenue', 7))
    expect(a).not.toBe('1600 pennsylvania avenue')
    expect(a!.startsWith('1600 p') || a!.startsWith('1600 pennsylvania a')).toBe(true)
    expect(typoVariant('10 st', 1)).toBeNull()
    const variants = new Set(Array.from({ length: 50 }, (_, s) => typoVariant('hauptstrasse 12 berlin', s)))
    expect(variants.size).toBeGreaterThan(10)
    for (const v of variants) expect(v!.split(' ')[1]).toBe('12')
  })

  it('expands clean rows into prefix and typo rows', () => {
    const rows = expandRows([{ q: '8 rue de miromesnil paris', class: 'clean', country: 'FR', expectText: 'Miromesnil' }], 3)
    expect(expandRows([{ q: '8 rue de miromesnil paris', class: 'clean', country: 'FR', asWritten: true }])).toHaveLength(1)
    expect(rows.map(r => r.class)).toEqual(['clean', 'prefix', 'typo'])
    expect(rows[1]!.q).toBe('8 rue de miromesnil par')
    expect(rows[1]!.maxRank).toBe(5)
  })

  it('fails below thresholds, on a pinned failure, and on a baseline drop', () => {
    const report = { country: 'FR', byClass: { clean: { rows: 100, recallAt1: 0.94, recallAt5: 0.99 }, typo: { rows: 100, recallAt1: 0.9, recallAt5: 0.95 } }, medianKeystrokes: 9, failures: [], pinnedFailures: 1 }
    const verdict = judgeGolden([report], undefined, { FR: { typo: 0.93 } })
    expect(verdict.ok).toBe(false)
    expect(verdict.reasons).toEqual([
      'FR: 1 pinned row(s) failed',
      'FR: clean recall@1 94.0% < 95%',
      'FR: typo recall@1 dropped from 93.0% to 90.0%',
    ])
    expect(rankOf([{ text: 'a' }, { id: 'x', text: 'b' }], { q: '', class: 'clean', country: 'FR', expectId: 'x' })).toBe(2)
    // Any one of several ids: 1600 Pennsylvania Ave in Washington is NW and SE.
    expect(rankOf([{ id: 'se', text: 'a' }, { id: 'nw', text: 'b' }], { q: '', class: 'clean', country: 'US', expectIds: ['nw', 'se'] })).toBe(1)
    expect(rankOf([{ text: 'a' }, { id: 'pa', text: 'b' }], { q: '', class: 'clean', country: 'US', expectIds: ['nw', 'se'] })).toBeNull()
  })
})

describe('a golden miss says what it expected and what came first', () => {
  it('records the expected id and the first three results', async () => {
    const row: GoldenRow = { q: '1 bay street boston', class: 'clean', country: 'US', expectId: 'mhq:address:7:1' }
    const search = async () => [{ id: 'mhq:address:8:1', text: '1 Bay Street, Boston' }, { id: 'mhq:address:7:1', text: '1 Bay Street, Boston' }, { id: 'a', text: 'A' }, { id: 'b', text: 'B' }]
    const [report] = await evaluateGolden([row], search)
    expect(report!.failures).toEqual([{ q: row.q, class: 'clean', rank: 2, pinned: false, expected: 'mhq:address:7:1', got: [{ id: 'mhq:address:8:1', text: '1 Bay Street, Boston' }, { id: 'mhq:address:7:1', text: '1 Bay Street, Boston' }, { id: 'a', text: 'A' }] }])
  })
})
