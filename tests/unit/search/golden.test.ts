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

  it('keeps a row\'s typo when other rows and countries are added', () => {
    const row: GoldenRow = { q: '8 rue de miromesnil paris', class: 'clean', country: 'FR', expectText: 'Miromesnil' }
    const typo = (rows: GoldenRow[]) => expandRows(rows).find(r => r.class === 'typo' && r.country === 'FR')!.q
    expect(typo([{ q: 'hauptstrasse 12 berlin', class: 'clean', country: 'DE', expectText: 'Berlin' }, row])).toBe(typo([row]))
  })

  it('leaves out of recall what the release does not have, and fails when that is a lot', async () => {
    const place = (id: string, q: string): GoldenRow => ({ q, class: 'clean', country: 'HU', expectId: id })
    const rows = Array.from({ length: 10 }, (_, i) => place(`mhq:place:${i}`, `town${i}`))
    const asked: string[] = []
    const run = (list: GoldenRow[]) => evaluateGolden(
      expandRows(list),
      async ({ q }) => q.startsWith('gone') ? [] : [{ id: `mhq:place:${q === 'town9' ? 'other' : list.find(r => r.q === q)?.expectId?.split(':')[2]}`, text: q }],
      { inRelease: async (id) => { asked.push(id); return !id.includes('gone') } },
    )
    const [report] = await run([...rows, place('mhq:place:gone', 'gone')])
    expect(report!.absent).toEqual(['gone'])
    // One of ten is missed although the release has it.
    expect(report!.byClass.clean).toMatchObject({ rows: 10, recallAt1: 0.9 })
    expect(asked.filter(id => id === 'mhq:place:gone')).toHaveLength(1)
    expect(judgeGolden([report!]).reasons).toEqual(['HU: clean recall@1 90.0% < 95%'])
    const [many] = await run([...rows.slice(0, 9), place('mhq:place:gone1', 'gone1'), place('mhq:place:gone2', 'gone2')])
    expect(judgeGolden([many!]).reasons).toEqual(['HU: the release lacks 2 of the 11 features its rows name'])
    // Not asked to tell them apart, as in the release gate: a miss.
    expect((await evaluateGolden([place('mhq:place:gone', 'gone')], async () => []))[0]!.byClass.clean).toMatchObject({ rows: 1, recallAt1: 0 })
  })

  it('judges a query asked as written by itself, outside the sampled recall', async () => {
    // The street, once a release has it, or its town until then.
    const numbered: GoldenRow = { q: '350 5th ave new york', class: 'clean', country: 'US', expectText: '350 5 Avenue, New York' }
    expect(['350 5 Avenue, New York, NY 10118', '350 5th Avenue, New York, NY 10118', '350 15th Avenue, New York, NY'].map(text => rankOf([{ text }], numbered))).toEqual([1, 1, null])
    const either: GoldenRow = { q: 'grafton street dublin', class: 'clean', country: 'IE', expectText: 'Dublin, Leinster', orText: ['Grafton Street, Dublin'] }
    expect(['Dublin, Leinster', 'Grafton Street, Dublin 2', 'Grafton Road, Dublin'].map(text => rankOf([{ text }], either))).toEqual([1, 1, null])
    // A row without a postcode does not say that the answer has none; one that names it does.
    const milan: GoldenRow = { q: 'corso vittorio emanuele ii 20 milano', class: 'clean', country: 'IT', expectText: 'Corso Vittorio Emanuele Secondo 20, Milano' }
    expect(['Corso Vittorio Emanuele Secondo 20, 20121 Milano, Lombardia', 'Corso Vittorio Emanuele Secondo 20, Milano', 'Corso Vittorio Emanuele Secondo 20, 80121 Napoli', 'Corso Vittorio Emanuele Secondo 20121 Milano'].map(text => rankOf([{ text }], milan))).toEqual([1, 1, null, null])
    const tapachula: GoldenRow = { q: 'calle hidalgo 20', class: 'clean', country: 'MX', expectText: 'Calle Hidalgo 20, 30796 Tapachula' }
    expect(['Calle Hidalgo 20, 30796 Tapachula', 'Calle Hidalgo 20, 30700 Tapachula'].map(text => rankOf([{ text }], tapachula))).toEqual([1, null])
    const sampled: GoldenRow = { q: '8 rue de miromesnil paris', class: 'clean', country: 'FR', expectText: 'Miromesnil' }
    const landmark: GoldenRow = { q: 'tour eiffel', class: 'clean', country: 'FR', expectText: 'Eiffel', pinned: true, asWritten: true }
    const [report] = await evaluateGolden([sampled, landmark], async () => [{ text: '8 Rue de Miromesnil, Paris' }])
    expect(report!.byClass.clean).toEqual({ rows: 1, recallAt1: 1, recallAt5: 1 })
    expect(judgeGolden([report!]).reasons).toEqual(['FR: 1 pinned row(s) failed'])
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
